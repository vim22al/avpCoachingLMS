import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import type { RequestMeta } from '../auth/auth-context.js';

/** The full client or the client inside an interactive transaction. */
export type Db = PrismaClient | Prisma.TransactionClient;

export interface AuditEntry {
  /** Null for anonymous or system actions. */
  actorUserId: string | null;
  /** Dotted verb, e.g. `auth.login`, `session.revoke`. */
  action: string;
  entityType: string;
  entityId?: string | null;
  /** Small summary only — never passwords, tokens, token hashes or full request bodies. */
  metadata?: Prisma.InputJsonObject;
  meta?: RequestMeta;
}

/** Writes one AuditLog row (docs/SECURITY.md §13). Pass `tx` to make it part of a transaction. */
export async function recordAudit(db: Db, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({
    data: {
      actorUserId: entry.actorUserId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      ...(entry.metadata ? { metadata: entry.metadata } : {}),
      ipAddress: entry.meta?.ip ?? null,
      requestId: entry.meta?.requestId ?? null,
    },
  });
}
