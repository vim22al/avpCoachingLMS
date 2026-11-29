import {
  buildPaginationMeta,
  type CreateSupportTicketRequest,
  type MyTicketListQuery,
  type MyTicketListResponse,
  type SupportMessageRequest,
  type SupportTicketDetail,
  type SupportTicketSummary,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { AppError } from '../../utils/app-error.js';
import type { AuthContext } from '../auth/auth-context.js';
import { notFound } from '../courses/course-helpers.js';

// Support tickets, student side (PRD §4.7). Every lookup includes `userId` from the session,
// so another student's ticket behaves exactly like an unknown id (404). Messages are plain
// text and rendered escaped. The admin inbox arrives in Phase 9.

/**
 * Locks a ticket row until the transaction ends. Every status change (student reply, admin
 * reply, admin status change) reads the status after this, so none writes back a stale one.
 */
export async function lockTicket(tx: Prisma.TransactionClient, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM support_tickets WHERE id = ${id} FOR UPDATE`;
}

const summarySelect = {
  id: true,
  subject: true,
  category: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { messages: true } },
} as const satisfies Prisma.SupportTicketSelect;

const detailSelect = {
  ...summarySelect,
  messages: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    // Never the author's identity: staff appear as "Support".
    select: { id: true, body: true, isFromAdmin: true, createdAt: true },
  },
} as const satisfies Prisma.SupportTicketSelect;

type SummaryRow = Prisma.SupportTicketGetPayload<{ select: typeof summarySelect }>;
type DetailRow = Prisma.SupportTicketGetPayload<{ select: typeof detailSelect }>;

function toSummary(row: SummaryRow): SupportTicketSummary {
  return {
    id: row.id,
    subject: row.subject,
    category: row.category,
    status: row.status,
    messageCount: row._count.messages,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toDetail(row: DetailRow): SupportTicketDetail {
  return {
    ...toSummary(row),
    messages: row.messages.map((message) => ({
      id: message.id,
      body: message.body,
      fromSupport: message.isFromAdmin,
      createdAt: message.createdAt.toISOString(),
    })),
  };
}

const ticketNotFound = () => notFound('Ticket');

export function createSupportService({ prisma }: { prisma: PrismaClient }) {
  async function loadOwn(auth: AuthContext, id: string): Promise<SupportTicketDetail> {
    const row = await prisma.supportTicket.findFirst({
      where: { id, userId: auth.user.id },
      select: detailSelect,
    });
    if (!row) throw ticketNotFound();
    return toDetail(row);
  }

  return {
    /** POST /me/support-tickets — name and email come from the account, not the body. */
    async create(
      auth: AuthContext,
      input: CreateSupportTicketRequest,
    ): Promise<SupportTicketDetail> {
      const row = await prisma.supportTicket.create({
        data: {
          userId: auth.user.id,
          email: auth.user.email,
          name: auth.user.name,
          subject: input.subject,
          category: input.category,
          messages: { create: { authorId: auth.user.id, isFromAdmin: false, body: input.message } },
        },
        select: detailSelect,
      });
      return toDetail(row);
    },

    /** GET /me/support-tickets — most recently active first. */
    async list(auth: AuthContext, query: MyTicketListQuery): Promise<MyTicketListResponse> {
      const where: Prisma.SupportTicketWhereInput = {
        userId: auth.user.id,
        ...(query.status ? { status: query.status } : {}),
      };
      const [total, rows] = await Promise.all([
        prisma.supportTicket.count({ where }),
        prisma.supportTicket.findMany({
          where,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: summarySelect,
        }),
      ]);
      return { data: rows.map(toSummary), meta: buildPaginationMeta(query, total) };
    },

    get: loadOwn,

    /**
     * POST /me/support-tickets/:id/messages — a reply on a RESOLVED ticket reopens it;
     * CLOSED tickets take no more messages (start a new ticket).
     */
    async addMessage(
      auth: AuthContext,
      id: string,
      input: SupportMessageRequest,
    ): Promise<SupportTicketDetail> {
      await runTransaction(prisma, async (tx) => {
        // Locked: an admin closing the ticket at the same moment must not be overwritten with
        // the status read here.
        await lockTicket(tx, id);
        const ticket = await tx.supportTicket.findFirst({
          where: { id, userId: auth.user.id },
          select: { status: true },
        });
        if (!ticket) throw ticketNotFound();
        if (ticket.status === 'CLOSED') {
          throw new AppError(
            409,
            'ILLEGAL_STATE',
            'This ticket is closed. Please open a new ticket.',
          );
        }
        await tx.supportTicketMessage.create({
          data: { ticketId: id, authorId: auth.user.id, isFromAdmin: false, body: input.body },
        });
        await tx.supportTicket.update({
          where: { id },
          data: { status: ticket.status === 'RESOLVED' ? 'OPEN' : ticket.status },
        });
      });
      return loadOwn(auth, id);
    },

    async openCount(userId: string): Promise<number> {
      return prisma.supportTicket.count({
        where: { userId, status: { in: ['OPEN', 'IN_PROGRESS'] } },
      });
    },
  };
}

export type SupportService = ReturnType<typeof createSupportService>;
