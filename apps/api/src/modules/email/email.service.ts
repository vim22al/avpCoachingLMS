import type { Logger } from 'pino';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import type { EmailProvider } from '../../providers/email/index.js';
import type { Db } from '../audit/audit.service.js';
import {
  SECRET_TEMPLATES,
  renderEmail,
  type EmailTemplateData,
  type EmailTemplateName,
  type TemplateContext,
} from './email-templates.js';

export const MAX_ATTEMPTS = 5;
const LAST_ERROR_MAX_LENGTH = 500;
/** A row left in SENDING this long (the process died mid-send) is put back in the queue. */
const STUCK_SENDING_MS = 15 * 60_000;

export interface SendEmailInput<Name extends EmailTemplateName> {
  template: Name;
  to: string;
  userId: string | null;
  data: EmailTemplateData[Name];
}

export interface EmailService {
  /**
   * Records a Notification row and sends immediately (auth emails must not wait for cron).
   * Never throws: a delivery failure is logged and recorded, and the caller's action stands.
   * Returns whether the provider accepted the message.
   */
  send<Name extends EmailTemplateName>(input: SendEmailInput<Name>): Promise<boolean>;
  /**
   * The `email-outbox` job: sends QUEUED, non-secret notifications that are due, oldest first.
   * A failure is retried with backoff (2^attempts minutes) up to MAX_ATTEMPTS, then FAILED.
   * Rows are claimed one at a time, so overlapping runs never send an email twice.
   */
  sendQueued(limit?: number, now?: Date): Promise<OutboxRunResult>;
}

export interface OutboxRunResult {
  sent: number;
  /** Delivery failed (will be retried unless attempts are used up). */
  failed: number;
  /** Not sent on purpose: recipient opted out, suspended, or the email no longer applies. */
  skipped: number;
  /** Rows stuck in SENDING that were put back in the queue. */
  reclaimed: number;
}

export interface EmailServiceDeps {
  prisma: PrismaClient;
  provider: EmailProvider;
  logger: Logger;
  env: Pick<Env, 'APP_NAME' | 'APP_URL' | 'EMAIL_FROM_ADDRESS'>;
}

// What a queued row stores, per template the outbox can (re)send. Recipients are looked up at
// send time from `userId`, so a changed email address is honoured.
const STORED_PAYLOADS = {
  'auth.password-changed': z.object({ name: z.string() }),
  'payment.purchase-success': z.object({
    name: z.string(),
    orderNumber: z.string(),
    courseTitle: z.string(),
    amount: z.string(),
    courseUrl: z.string(),
  }),
  'payment.failed': z.object({
    name: z.string(),
    orderNumber: z.string(),
    courseTitle: z.string(),
    retryUrl: z.string(),
  }),
  'payment.received-no-access': z.object({
    name: z.string(),
    orderNumber: z.string(),
    courseTitle: z.string(),
    amount: z.string(),
  }),
  'support.reply': z.object({
    name: z.string(),
    subject: z.string(),
    reply: z.string(),
    ticketUrl: z.string().nullable(),
  }),
  'enrollment.confirmed': z.object({
    name: z.string(),
    courseId: z.string(),
    courseTitle: z.string(),
    expiresOn: z.string().nullable(),
  }),
  // `enrollmentId` + `expiresAt` let the job drop a reminder whose enrollment changed meanwhile.
  'enrollment.expiry-reminder': z.object({
    name: z.string(),
    courseId: z.string(),
    courseTitle: z.string(),
    expiresOn: z.string(),
    daysLeft: z.number().int(),
    enrollmentId: z.string(),
    expiresAt: z.string(),
  }),
  // The body is stored once in `announcements`.
  announcement: z.object({ announcementId: z.string() }),
} satisfies Partial<Record<EmailTemplateName, z.ZodType>>;

export type QueueableTemplate = keyof typeof STORED_PAYLOADS;
export type StoredPayload<Name extends QueueableTemplate> = z.infer<(typeof STORED_PAYLOADS)[Name]>;
const QUEUEABLE_TEMPLATES = Object.keys(STORED_PAYLOADS) as QueueableTemplate[];

export interface QueuedEmail<Name extends QueueableTemplate> {
  template: Name;
  userId: string;
  subject: string;
  payload: StoredPayload<Name>;
  /** Unique; a second email with the same key is not queued. */
  dedupeKey?: string;
  sendAfter?: Date;
}

/**
 * Queues emails in the outbox (inside the caller's transaction when given one). Rows whose
 * `dedupeKey` already exists are skipped. Returns how many rows were added.
 */
export async function queueEmails<Name extends QueueableTemplate>(
  db: Db,
  emails: QueuedEmail<Name>[],
): Promise<number> {
  if (emails.length === 0) return 0;
  const result = await db.notification.createMany({
    data: emails.map((email) => ({
      userId: email.userId,
      channel: 'EMAIL' as const,
      template: email.template,
      subject: email.subject.slice(0, 200),
      payload: email.payload,
      status: 'QUEUED' as const,
      dedupeKey: email.dedupeKey ?? null,
      ...(email.sendAfter ? { sendAfter: email.sendAfter } : {}),
    })),
    skipDuplicates: true,
  });
  return result.count;
}

/** "15 Nov 2026" — a date as students in India read it (IST). */
export function formatEmailDate(date: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function backoffMs(attempts: number): number {
  return 2 ** attempts * 60_000;
}

function describeError(err: unknown): string {
  const message = err instanceof Error ? `${err.name}: ${err.message}` : 'Unknown error';
  return message.slice(0, LAST_ERROR_MAX_LENGTH);
}

type Resolved =
  | { ok: true; template: EmailTemplateName; data: EmailTemplateData[EmailTemplateName] }
  | { ok: false; reason: string; skipped: boolean };

interface Recipient {
  email: string;
  name: string;
  status: 'ACTIVE' | 'SUSPENDED';
  announcementEmails: boolean;
}

export function createEmailService({
  prisma,
  provider,
  logger,
  env,
}: EmailServiceDeps): EmailService {
  const ctx: TemplateContext = { appName: env.APP_NAME, appUrl: env.APP_URL.replace(/\/$/, '') };

  async function deliver(
    notificationId: string,
    to: string,
    template: EmailTemplateName,
    attempts: number,
    rendered: ReturnType<typeof renderEmail>,
    now: () => Date,
  ): Promise<boolean> {
    let providerMessageId: string | null;
    try {
      ({ providerMessageId } = await provider.send({
        to,
        from: env.EMAIL_FROM_ADDRESS,
        ...rendered,
      }));
    } catch (err) {
      const retry = !SECRET_TEMPLATES.has(template) && attempts < MAX_ATTEMPTS;
      logger.error({ err, notificationId, template, retry }, 'Email delivery failed');
      await prisma.notification
        .update({
          where: { id: notificationId },
          data: {
            status: retry ? 'QUEUED' : 'FAILED',
            attempts,
            lastError: describeError(err),
            sendAfter: new Date(now().getTime() + backoffMs(attempts)),
          },
        })
        .catch((updateErr: unknown) =>
          logger.error({ err: updateErr, notificationId }, 'Could not record email failure'),
        );
      return false;
    }
    // Sent. Recording it is kept apart from the send: a failed write must not put the email
    // back in the queue, which would send it again. It is tried once more; should that fail
    // too, the row stays SENDING and the log says so.
    const record = () =>
      prisma.notification.update({
        where: { id: notificationId },
        data: { status: 'SENT', attempts, sentAt: now(), providerMessageId, lastError: null },
      });
    try {
      await record();
    } catch (err) {
      logger.error({ err, notificationId }, 'Email sent, but recording it failed; trying again');
      await record().catch((retryErr: unknown) =>
        logger.error({ err: retryErr, notificationId }, 'Email sent; could not record it'),
      );
    }
    return true;
  }

  /** Builds the template data for a queued row, or explains why it must not be sent. */
  async function resolve(
    template: QueueableTemplate,
    payload: unknown,
    user: Recipient,
    now: Date,
  ): Promise<Resolved> {
    const parsed = STORED_PAYLOADS[template].safeParse(payload);
    if (!parsed.success) return { ok: false, reason: 'Payload no longer valid', skipped: false };
    if (template === 'announcement') {
      if (!user.announcementEmails) {
        return { ok: false, reason: 'Recipient opted out of announcements', skipped: true };
      }
      if (user.status !== 'ACTIVE') {
        return { ok: false, reason: 'Recipient account is suspended', skipped: true };
      }
      const { announcementId } = parsed.data as StoredPayload<'announcement'>;
      const announcement = await prisma.announcement.findUnique({
        where: { id: announcementId },
        select: { subject: true, bodyHtml: true, bodyText: true },
      });
      if (!announcement) return { ok: false, reason: 'Announcement deleted', skipped: true };
      return { ok: true, template, data: { name: user.name, ...announcement } };
    }
    if (template === 'enrollment.expiry-reminder') {
      const data = parsed.data as StoredPayload<'enrollment.expiry-reminder'>;
      const enrollment = await prisma.enrollment.findUnique({
        where: { id: data.enrollmentId },
        select: { status: true, expiresAt: true },
      });
      // Extended, revoked or already over: the reminder no longer applies.
      if (
        enrollment?.status !== 'ACTIVE' ||
        enrollment.expiresAt?.toISOString() !== data.expiresAt ||
        enrollment.expiresAt.getTime() <= now.getTime()
      ) {
        return {
          ok: false,
          reason: 'Enrollment changed since the reminder was queued',
          skipped: true,
        };
      }
      return {
        ok: true,
        template,
        data: {
          name: data.name,
          courseId: data.courseId,
          courseTitle: data.courseTitle,
          expiresOn: data.expiresOn,
          daysLeft: data.daysLeft,
        },
      };
    }
    return { ok: true, template, data: parsed.data as EmailTemplateData[EmailTemplateName] };
  }

  return {
    async send(input) {
      const rendered = renderEmail(input.template, input.data, ctx);
      // Secret templates keep no data at all: the payload must never contain one-time links.
      const payload: Prisma.InputJsonObject = SECRET_TEMPLATES.has(input.template)
        ? {}
        : input.data;
      let notificationId: string;
      try {
        const notification = await prisma.notification.create({
          data: {
            userId: input.userId,
            channel: 'EMAIL',
            template: input.template,
            subject: rendered.subject.slice(0, 200),
            payload,
            status: 'SENDING',
          },
          select: { id: true },
        });
        notificationId = notification.id;
      } catch (err) {
        logger.error({ err, template: input.template }, 'Could not record email notification');
        return false;
      }
      return deliver(notificationId, input.to, input.template, 1, rendered, () => new Date());
    },

    async sendQueued(limit = 50, now = new Date()) {
      const clock = () => now;
      const reclaim = await prisma.notification.updateMany({
        where: {
          status: 'SENDING',
          channel: 'EMAIL',
          template: { in: QUEUEABLE_TEMPLATES },
          updatedAt: { lt: new Date(now.getTime() - STUCK_SENDING_MS) },
        },
        data: { status: 'QUEUED' },
      });
      if (reclaim.count > 0) logger.warn({ count: reclaim.count }, 'Reclaimed stuck emails');

      const due = await prisma.notification.findMany({
        where: {
          status: 'QUEUED',
          channel: 'EMAIL',
          sendAfter: { lte: now },
          template: { in: QUEUEABLE_TEMPLATES },
        },
        orderBy: [{ sendAfter: 'asc' }, { id: 'asc' }],
        take: limit,
        select: { id: true, template: true, payload: true, attempts: true, userId: true },
      });
      const result: OutboxRunResult = { sent: 0, failed: 0, skipped: 0, reclaimed: reclaim.count };
      for (const row of due) {
        // Claim the row so two overlapping job runs never send the same email twice.
        const claimed = await prisma.notification.updateMany({
          where: { id: row.id, status: 'QUEUED' },
          data: { status: 'SENDING' },
        });
        if (claimed.count === 0) continue;
        const user = row.userId
          ? await prisma.user.findUnique({
              where: { id: row.userId },
              select: { email: true, name: true, status: true, announcementEmails: true },
            })
          : null;
        const resolved: Resolved = user
          ? await resolve(row.template as QueueableTemplate, row.payload, user, now)
          : { ok: false, reason: 'Recipient no longer exists', skipped: false };
        if (!resolved.ok || !user) {
          await prisma.notification.update({
            where: { id: row.id },
            data: { status: 'FAILED', lastError: resolved.ok ? null : resolved.reason },
          });
          if (!resolved.ok && resolved.skipped) result.skipped += 1;
          else result.failed += 1;
          continue;
        }
        const ok = await deliver(
          row.id,
          user.email,
          resolved.template,
          row.attempts + 1,
          renderEmail(resolved.template, resolved.data, ctx),
          clock,
        );
        if (ok) result.sent += 1;
        else result.failed += 1;
      }
      return result;
    },
  };
}
