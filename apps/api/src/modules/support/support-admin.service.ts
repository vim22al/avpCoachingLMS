import type { Logger } from 'pino';
import {
  buildPaginationMeta,
  type AdminTicketDetail,
  type AdminTicketListItem,
  type AdminTicketListQuery,
  type AdminTicketListResponse,
  type adminTicketReplyRequestSchema,
  type UpdateTicketRequest,
} from '@avp/shared';
import type { z } from 'zod';
import type { Env } from '../../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { AppError } from '../../utils/app-error.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { notFound } from '../courses/course-helpers.js';
import type { EmailService } from '../email/email.service.js';
import { lockTicket } from './support.service.js';

// Support inbox, admin side (docs/API.md §8 /admin/support/tickets, PRD §4.13). Builds on the
// student-side tickets (support.service.ts): an admin reply is a SupportTicketMessage with
// `isFromAdmin`, so the student sees it in their dashboard as "Support". Contact-form tickets
// (no account) get the reply by email only. Every mutation is audit-logged.

export interface SupportAdminServiceDeps {
  prisma: PrismaClient;
  emailService: EmailService;
  logger: Logger;
  env: Pick<Env, 'APP_URL'>;
}

const listSelect = {
  id: true,
  subject: true,
  category: true,
  status: true,
  name: true,
  email: true,
  createdAt: true,
  updatedAt: true,
  user: { select: { id: true, name: true, email: true } },
  _count: { select: { messages: true } },
} as const satisfies Prisma.SupportTicketSelect;

const detailSelect = {
  ...listSelect,
  messages: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      body: true,
      isFromAdmin: true,
      createdAt: true,
      author: { select: { id: true, name: true } },
    },
  },
} as const satisfies Prisma.SupportTicketSelect;

type ListRow = Prisma.SupportTicketGetPayload<{ select: typeof listSelect }>;

function toListItem(row: ListRow): AdminTicketListItem {
  return {
    id: row.id,
    subject: row.subject,
    category: row.category,
    status: row.status,
    name: row.name,
    email: row.email,
    user: row.user,
    messageCount: row._count.messages,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function createSupportAdminService({
  prisma,
  emailService,
  logger,
  env,
}: SupportAdminServiceDeps) {
  const appUrl = env.APP_URL.replace(/\/$/, '');

  async function get(id: string): Promise<AdminTicketDetail> {
    const row = await prisma.supportTicket.findUnique({ where: { id }, select: detailSelect });
    if (!row) throw notFound('Ticket');
    return {
      ...toListItem(row),
      messages: row.messages.map((message) => ({
        id: message.id,
        body: message.body,
        fromSupport: message.isFromAdmin,
        author: message.author,
        createdAt: message.createdAt.toISOString(),
      })),
    };
  }

  return {
    /** GET /admin/support/tickets — most recently active first. */
    async list(query: AdminTicketListQuery): Promise<AdminTicketListResponse> {
      const where: Prisma.SupportTicketWhereInput = {
        ...(query.status ? { status: query.status } : {}),
        ...(query.category ? { category: query.category } : {}),
        ...(query.userId ? { userId: query.userId } : {}),
        ...(query.q
          ? {
              OR: [
                { subject: { contains: query.q } },
                { email: { contains: query.q } },
                { name: { contains: query.q } },
              ],
            }
          : {}),
      };
      const [total, rows] = await Promise.all([
        prisma.supportTicket.count({ where }),
        prisma.supportTicket.findMany({
          where,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: listSelect,
        }),
      ]);
      return { data: rows.map(toListItem), meta: buildPaginationMeta(query, total) };
    },

    /** GET /admin/support/tickets/:ticketId — the full thread. */
    get,

    /**
     * POST /admin/support/tickets/:ticketId/messages — CLOSED tickets take no replies (reopen
     * them first). Without `status`, an OPEN ticket moves to IN_PROGRESS.
     */
    async reply(
      auth: AuthContext,
      id: string,
      input: z.output<typeof adminTicketReplyRequestSchema>,
      meta: RequestMeta,
    ): Promise<AdminTicketDetail> {
      const ticket = await runTransaction(prisma, async (tx) => {
        await lockTicket(tx, id);
        const row = await tx.supportTicket.findUnique({
          where: { id },
          select: { id: true, status: true, subject: true, name: true, email: true, userId: true },
        });
        if (!row) throw notFound('Ticket');
        if (row.status === 'CLOSED') {
          throw new AppError(409, 'ILLEGAL_STATE', 'This ticket is closed. Reopen it to reply.');
        }
        const status = input.status ?? (row.status === 'OPEN' ? 'IN_PROGRESS' : row.status);
        const message = await tx.supportTicketMessage.create({
          data: { ticketId: id, authorId: auth.user.id, isFromAdmin: true, body: input.body },
          select: { id: true },
        });
        // Always touch the ticket so it sorts as recently active.
        await tx.supportTicket.update({ where: { id }, data: { status, updatedAt: new Date() } });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'support.reply',
          entityType: 'SupportTicket',
          entityId: id,
          metadata: {
            messageId: message.id,
            notify: input.notify,
            ...(status !== row.status ? { statusFrom: row.status, statusTo: status } : {}),
          },
          meta,
        });
        return row;
      });

      if (input.notify) {
        const sent = await emailService.send({
          template: 'support.reply',
          to: ticket.email,
          userId: ticket.userId,
          data: {
            name: ticket.name,
            subject: ticket.subject,
            reply: input.body,
            ticketUrl: ticket.userId ? `${appUrl}/dashboard/support/${ticket.id}` : null,
          },
        });
        if (!sent) logger.warn({ ticketId: ticket.id }, 'Support reply email not delivered');
      }
      return get(id);
    },

    /** PATCH /admin/support/tickets/:ticketId — any status to any other. */
    async update(
      auth: AuthContext,
      id: string,
      input: UpdateTicketRequest,
      meta: RequestMeta,
    ): Promise<AdminTicketDetail> {
      await runTransaction(prisma, async (tx) => {
        await lockTicket(tx, id);
        const row = await tx.supportTicket.findUnique({
          where: { id },
          select: { status: true },
        });
        if (!row) throw notFound('Ticket');
        if (row.status === input.status) return;
        await tx.supportTicket.update({ where: { id }, data: { status: input.status } });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'support.status_change',
          entityType: 'SupportTicket',
          entityId: id,
          metadata: { from: row.status, to: input.status },
          meta,
        });
      });
      return get(id);
    },
  };
}

export type SupportAdminService = ReturnType<typeof createSupportAdminService>;
