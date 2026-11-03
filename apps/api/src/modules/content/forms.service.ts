import type { Logger } from 'pino';
import {
  buildPaginationMeta,
  CONTACT_TICKET_CATEGORY,
  type contactRequestSchema,
  HONEYPOT_FIELD,
  type leadRequestSchema,
  type AdminLeadListQuery,
  type AdminLeadListResponse,
} from '@avp/shared';
import type { z } from 'zod';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { notFound } from '../courses/course-helpers.js';

// Public forms (docs/API.md §4 POST /contact, POST /leads; rate-limited per IP in the router)
// and the admin side of leads.
//
// Leads storage (decided Phase 9): a small `Lead` table (one row per email; a repeat sign-up only
// refreshes `updatedAt`). Notification rows are an email outbox and SupportTicket is an inbox, so
// neither fits a mailing list. Both forms answer 204 whatever happens, so they never reveal
// whether an email is already known, and a filled honeypot field silently stores nothing.

export function createFormsService({ prisma, logger }: { prisma: PrismaClient; logger: Logger }) {
  const isBot = (body: { [HONEYPOT_FIELD]?: string | undefined }) =>
    (body[HONEYPOT_FIELD] ?? '').trim() !== '';

  return {
    /** POST /leads */
    async submitLead(input: z.output<typeof leadRequestSchema>, meta: RequestMeta): Promise<void> {
      if (isBot(input)) {
        logger.info({ event: 'lead.honeypot', requestId: meta.requestId }, 'Lead dropped');
        return;
      }
      await prisma.lead.upsert({
        where: { email: input.email },
        create: { email: input.email, name: input.name ?? null },
        // Keeps the first name given; a repeat sign-up only refreshes updatedAt.
        update: { updatedAt: new Date() },
      });
    },

    /**
     * POST /contact — a support ticket (category CONTACT). A signed-in visitor's ticket is
     * linked to their account (they then see replies in their dashboard), with the account's
     * name and email; anonymous visitors get replies by email.
     */
    async submitContact(
      auth: AuthContext | null,
      input: z.output<typeof contactRequestSchema>,
      meta: RequestMeta,
    ): Promise<void> {
      if (isBot(input)) {
        logger.info({ event: 'contact.honeypot', requestId: meta.requestId }, 'Contact dropped');
        return;
      }
      const ticket = await prisma.supportTicket.create({
        data: {
          userId: auth?.user.id ?? null,
          name: auth?.user.name ?? input.name,
          email: auth?.user.email ?? input.email,
          subject: input.subject,
          category: CONTACT_TICKET_CATEGORY,
          messages: {
            create: { authorId: auth?.user.id ?? null, isFromAdmin: false, body: input.message },
          },
        },
        select: { id: true },
      });
      logger.info({ event: 'contact.ticket_created', ticketId: ticket.id }, 'Contact received');
    },

    /** GET /admin/leads — newest first. */
    async listLeads(query: AdminLeadListQuery): Promise<AdminLeadListResponse> {
      const where = query.q
        ? { OR: [{ email: { contains: query.q } }, { name: { contains: query.q } }] }
        : {};
      const [total, rows] = await Promise.all([
        prisma.lead.count({ where }),
        prisma.lead.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);
      return {
        data: rows.map((row) => ({
          id: row.id,
          email: row.email,
          name: row.name,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        })),
        meta: buildPaginationMeta(query, total),
      };
    },

    /** DELETE /admin/leads/:leadId — e.g. on an unsubscribe or erasure request. */
    async deleteLead(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
      await runTransaction(prisma, async (tx) => {
        const lead = await tx.lead.findUnique({ where: { id }, select: { id: true } });
        if (!lead) throw notFound('Lead');
        await tx.lead.delete({ where: { id } });
        // No email in the audit row: the point of deleting is to forget it.
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'lead.delete',
          entityType: 'Lead',
          entityId: id,
          meta,
        });
      });
    },
  };
}

export type FormsService = ReturnType<typeof createFormsService>;
