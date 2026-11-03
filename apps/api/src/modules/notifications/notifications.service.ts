import type { Logger } from 'pino';
import {
  buildPaginationMeta,
  type AdminAnnouncement,
  type AdminAnnouncementListQuery,
  type AdminAnnouncementListResponse,
  type CreateAnnouncementRequest,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { htmlToText } from '../../utils/html-to-text.js';
import { sanitizeRichText } from '../../utils/sanitize-html.js';
import { recordAudit, type Db } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { notFound, validationError } from '../courses/course-helpers.js';
import { formatEmailDate, queueEmails, type QueuedEmail } from '../email/email.service.js';

// Outbox notifications beyond the auth and purchase emails (PRD §4.15, ARCHITECTURE.md §8):
// enrollment confirmations, expiry reminders and admin announcements. Everything here only
// queues rows; the `email-outbox` job delivers them with retries.

const DAY_MS = 86_400_000;
/** Recipients written per INSERT when an announcement is queued. */
export const ANNOUNCEMENT_BATCH_SIZE = 500;
const REMINDER_BATCH_SIZE = 500;

/** The two reminders (PRD §4.15): 7 days and 1 day before an enrollment ends. */
export const EXPIRY_REMINDERS = [
  { kind: '1d', withinMs: DAY_MS, daysLeft: 1 },
  { kind: '7d', withinMs: 7 * DAY_MS, daysLeft: 7 },
] as const;

/**
 * Queues the "you are enrolled" email for a new enrollment, inside the caller's transaction.
 * Purchases do not get it: their purchase confirmation already says the course is ready.
 */
export async function queueEnrollmentConfirmation(
  tx: Db,
  enrollment: { id: string; userId: string; courseId: string; expiresAt: Date | null },
  courseTitle: string,
): Promise<void> {
  const user = await tx.user.findUnique({
    where: { id: enrollment.userId },
    select: { name: true },
  });
  if (!user) return;
  await queueEmails(tx, [
    {
      template: 'enrollment.confirmed',
      userId: enrollment.userId,
      subject: `You are enrolled in ${courseTitle}`,
      payload: {
        name: user.name,
        courseId: enrollment.courseId,
        courseTitle,
        expiresOn: enrollment.expiresAt ? formatEmailDate(enrollment.expiresAt) : null,
      },
      dedupeKey: `enrollment-confirmed:${enrollment.id}`,
    },
  ]);
}

const announcementSelect = {
  id: true,
  subject: true,
  bodyHtml: true,
  recipientCount: true,
  createdAt: true,
  course: { select: { id: true, title: true } },
  createdBy: { select: { id: true, name: true } },
} as const satisfies Prisma.AnnouncementSelect;

type AnnouncementRow = Prisma.AnnouncementGetPayload<{ select: typeof announcementSelect }>;

export interface NotificationServiceDeps {
  prisma: PrismaClient;
  logger: Logger;
}

export function createNotificationService({ prisma, logger }: NotificationServiceDeps) {
  /**
   * Outbox delivery counts per announcement. Recipient rows carry the dedupe key
   * `announcement:<id>:<userId>`, so each count is a range scan of that unique index.
   */
  async function deliveryCounts(ids: string[]) {
    const entries = await Promise.all(
      ids.map(async (id) => {
        const groups = await prisma.notification.groupBy({
          by: ['status'],
          where: { dedupeKey: { startsWith: `announcement:${id}:` } },
          _count: { _all: true },
        });
        const delivery = { queued: 0, sent: 0, failed: 0 };
        for (const group of groups) {
          if (group.status === 'SENT') delivery.sent += group._count._all;
          else if (group.status === 'FAILED') delivery.failed += group._count._all;
          else delivery.queued += group._count._all;
        }
        return [id, delivery] as const;
      }),
    );
    return new Map(entries);
  }

  function toAdmin(
    row: AnnouncementRow,
    delivery: AdminAnnouncement['delivery'] = { queued: 0, sent: 0, failed: 0 },
  ): AdminAnnouncement {
    return {
      id: row.id,
      subject: row.subject,
      bodyHtml: row.bodyHtml,
      course: row.course,
      recipientCount: row.recipientCount,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      delivery,
    };
  }

  return {
    /**
     * POST /admin/announcements — stores the announcement once and queues one outbox row per
     * recipient, ANNOUNCEMENT_BATCH_SIZE rows per INSERT, all in one transaction (a failure
     * queues nothing, so retrying never emails anyone twice). Recipients: active students with
     * a confirmed email who have not opted out; with `courseId`, only those who can access the
     * course now. Opt-out is checked again when each email is sent.
     */
    async createAnnouncement(
      auth: AuthContext,
      input: CreateAnnouncementRequest,
      meta: RequestMeta,
      now = new Date(),
    ): Promise<AdminAnnouncement> {
      const bodyHtml = sanitizeRichText(input.bodyHtml);
      const bodyText = htmlToText(bodyHtml);
      if (!bodyText) throw validationError('bodyHtml', 'Message is required');

      const id = await runTransaction(
        prisma,
        async (tx) => {
          if (input.courseId) {
            const course = await tx.course.findUnique({
              where: { id: input.courseId },
              select: { id: true },
            });
            if (!course) throw notFound('Course');
          }
          const announcement = await tx.announcement.create({
            data: {
              subject: input.subject,
              bodyHtml,
              bodyText,
              courseId: input.courseId ?? null,
              createdById: auth.user.id,
            },
            select: { id: true },
          });
          const where: Prisma.UserWhereInput = {
            role: 'STUDENT',
            status: 'ACTIVE',
            emailVerifiedAt: { not: null },
            announcementEmails: true,
            ...(input.courseId
              ? {
                  enrollments: {
                    some: {
                      courseId: input.courseId,
                      status: 'ACTIVE',
                      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
                    },
                  },
                }
              : {}),
          };
          let recipients = 0;
          let cursor: string | undefined;
          for (;;) {
            const users = await tx.user.findMany({
              where,
              orderBy: { id: 'asc' },
              take: ANNOUNCEMENT_BATCH_SIZE,
              ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
              select: { id: true },
            });
            if (users.length === 0) break;
            recipients += await queueEmails(
              tx,
              users.map((user): QueuedEmail<'announcement'> => ({
                template: 'announcement',
                userId: user.id,
                subject: input.subject,
                payload: { announcementId: announcement.id },
                dedupeKey: `announcement:${announcement.id}:${user.id}`,
              })),
            );
            cursor = users.at(-1)?.id;
            if (users.length < ANNOUNCEMENT_BATCH_SIZE) break;
          }
          await tx.announcement.update({
            where: { id: announcement.id },
            data: { recipientCount: recipients },
          });
          await recordAudit(tx, {
            actorUserId: auth.user.id,
            action: 'announcement.create',
            entityType: 'Announcement',
            entityId: announcement.id,
            metadata: { subject: input.subject, courseId: input.courseId ?? null, recipients },
            meta,
          });
          return announcement.id;
        },
        { timeoutMs: 60_000 },
      );
      const row = await prisma.announcement.findUniqueOrThrow({
        where: { id },
        select: announcementSelect,
      });
      logger.info({ announcementId: id, recipients: row.recipientCount }, 'Announcement queued');
      return toAdmin(row, { queued: row.recipientCount, sent: 0, failed: 0 });
    },

    /** GET /admin/announcements — newest first, with delivery counts. */
    async listAnnouncements(
      query: AdminAnnouncementListQuery,
    ): Promise<AdminAnnouncementListResponse> {
      const [total, rows] = await Promise.all([
        prisma.announcement.count(),
        prisma.announcement.findMany({
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: announcementSelect,
        }),
      ]);
      const counts = await deliveryCounts(rows.map((row) => row.id));
      return {
        data: rows.map((row) => toAdmin(row, counts.get(row.id))),
        meta: buildPaginationMeta(query, total),
      };
    },

    /**
     * The `expiry-reminders` job: for ACTIVE enrollments ending within 7 days, queues the 7-day
     * reminder (more than a day left) or the 1-day reminder (a day or less left). Each reminder
     * is queued at most once per enrollment and end date (`dedupeKey`), so the job is idempotent
     * and can run hourly or daily; an extended enrollment gets fresh reminders for its new date.
     * An enrollment that starts with less than a day left gets only the 1-day reminder.
     */
    async queueExpiryReminders(now = new Date()): Promise<{ considered: number; queued: number }> {
      let considered = 0;
      let queued = 0;
      let cursor: string | undefined;
      for (;;) {
        const rows = await prisma.enrollment.findMany({
          where: {
            status: 'ACTIVE',
            expiresAt: { gt: now, lte: new Date(now.getTime() + 7 * DAY_MS) },
            course: { status: { not: 'DRAFT' } },
            user: { status: 'ACTIVE' },
          },
          orderBy: { id: 'asc' },
          take: REMINDER_BATCH_SIZE,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          select: {
            id: true,
            userId: true,
            courseId: true,
            expiresAt: true,
            user: { select: { name: true } },
            course: { select: { title: true } },
          },
        });
        if (rows.length === 0) break;
        const emails: QueuedEmail<'enrollment.expiry-reminder'>[] = [];
        for (const row of rows) {
          if (!row.expiresAt) continue;
          const left = row.expiresAt.getTime() - now.getTime();
          const reminder = EXPIRY_REMINDERS.find((candidate) => left <= candidate.withinMs);
          if (!reminder) continue;
          const expiresOn = formatEmailDate(row.expiresAt);
          emails.push({
            template: 'enrollment.expiry-reminder',
            userId: row.userId,
            subject: `Your access to ${row.course.title} ends on ${expiresOn}`,
            payload: {
              name: row.user.name,
              courseId: row.courseId,
              courseTitle: row.course.title,
              expiresOn,
              daysLeft: reminder.daysLeft === 1 ? 1 : Math.ceil(left / DAY_MS),
              enrollmentId: row.id,
              expiresAt: row.expiresAt.toISOString(),
            },
            dedupeKey: `expiry-reminder:${reminder.kind}:${row.id}:${row.expiresAt.getTime()}`,
          });
        }
        considered += rows.length;
        queued += await queueEmails(prisma, emails);
        cursor = rows.at(-1)?.id;
        if (rows.length < REMINDER_BATCH_SIZE) break;
      }
      if (queued > 0) logger.info({ queued }, 'Expiry reminders queued');
      return { considered, queued };
    },
  };
}

export type NotificationService = ReturnType<typeof createNotificationService>;
