import { Router } from 'express';
import {
  adminAuditLogQuerySchema,
  buildPaginationMeta,
  type AdminAuditLogListResponse,
  type AdminAuditLogQuery,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { resolveOptionalBounds } from '../../utils/report-range.js';

// Audit log viewer (docs/API.md §8 GET /admin/audit-logs, docs/SECURITY.md §13). Read-only.
// Writers already keep secrets out of metadata (audit.service.ts); as a second line of defence
// every value under a secret-looking key is replaced before it leaves the server.

const SECRET_KEY =
  /pass(word)?|secret|token|hash|signature|cookie|authorization|api[-_]?key|otp|csrf/i;
const REDACTED = '[REDACTED]';
const MAX_DEPTH = 8;

/** A copy of `value` with every property under a secret-looking key replaced by "[REDACTED]". */
export function redactAuditMetadata(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return REDACTED;
  if (Array.isArray(value)) return value.map((item) => redactAuditMetadata(item, depth + 1));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        SECRET_KEY.test(key) ? REDACTED : redactAuditMetadata(item, depth + 1),
      ]),
    );
  }
  return value;
}

export function createAuditLogService({ prisma }: { prisma: PrismaClient }) {
  return {
    async list(query: AdminAuditLogQuery): Promise<AdminAuditLogListResponse> {
      const { from, to } = resolveOptionalBounds(query);
      const where: Prisma.AuditLogWhereInput = {
        ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
        // Prefix match → LIKE 'prefix%' on the (action, createdAt) index.
        ...(query.action ? { action: { startsWith: query.action } } : {}),
        ...(query.entityType ? { entityType: query.entityType } : {}),
        ...(query.entityId ? { entityId: query.entityId } : {}),
        ...(from || to
          ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } }
          : {}),
      };
      const [total, rows] = await Promise.all([
        prisma.auditLog.count({ where }),
        prisma.auditLog.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: {
            id: true,
            action: true,
            entityType: true,
            entityId: true,
            metadata: true,
            ipAddress: true,
            requestId: true,
            createdAt: true,
            actor: { select: { id: true, name: true, email: true } },
          },
        }),
      ]);
      return {
        data: rows.map((row) => ({
          id: row.id,
          action: row.action,
          entityType: row.entityType,
          entityId: row.entityId,
          actor: row.actor,
          metadata: row.metadata === null ? null : redactAuditMetadata(row.metadata),
          ipAddress: row.ipAddress,
          requestId: row.requestId,
          createdAt: row.createdAt.toISOString(),
        })),
        meta: buildPaginationMeta(query, total),
      };
    },
  };
}

export type AuditLogService = ReturnType<typeof createAuditLogService>;

/** /admin/audit-logs */
export function createAdminAuditLogsRouter(auditLogService: AuditLogService): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    const query = adminAuditLogQuerySchema.parse(req.query);
    const body: AdminAuditLogListResponse = await auditLogService.list(query);
    res.json(body);
  });
  return router;
}
