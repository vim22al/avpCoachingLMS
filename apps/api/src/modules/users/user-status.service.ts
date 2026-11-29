import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { AppError } from '../../utils/app-error.js';
import { recordAudit } from '../audit/audit.service.js';
import type { RequestMeta } from '../auth/auth-context.js';
import { revokeUserSessions } from '../auth/session.service.js';

export interface SuspendUserInput {
  userId: string;
  /** The admin performing the action (null for system actions). */
  actorUserId: string | null;
  /** Short free-text reason for the audit log. */
  reason?: string;
  meta?: RequestMeta;
}

/**
 * Suspends a user and revokes all of their sessions in one transaction (docs/SECURITY.md §2:
 * "revocation on suspension"). Phase 9's admin user management calls this; the session loader
 * also rejects any session of a non-ACTIVE user as a safety net. Suspending an already
 * suspended user is a no-op apart from revoking stray sessions. Returns the number of
 * sessions revoked.
 */
export async function suspendUser(prisma: PrismaClient, input: SuspendUserInput): Promise<number> {
  const result = await runTransaction(prisma, async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: input.userId },
      select: { id: true, status: true },
    });
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
    if (user.status !== 'SUSPENDED') {
      await tx.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } });
    }
    const revokedSessions = await revokeUserSessions(tx, user.id, 'SUSPENDED');
    // Pending one-time links (password reset, device reset, email verification) die with the
    // sessions: nothing sent before the suspension stays usable.
    const unused = { userId: user.id, usedAt: null };
    await tx.passwordResetToken.deleteMany({ where: unused });
    await tx.deviceResetToken.deleteMany({ where: unused });
    await tx.emailVerificationToken.deleteMany({ where: unused });
    await recordAudit(tx, {
      actorUserId: input.actorUserId,
      action: 'user.suspend',
      entityType: 'User',
      entityId: user.id,
      metadata: {
        previousStatus: user.status,
        revokedSessions,
        ...(input.reason ? { reason: input.reason.slice(0, 200) } : {}),
      },
      ...(input.meta ? { meta: input.meta } : {}),
    });
    return revokedSessions;
  });
  return result;
}

/**
 * Lets a suspended user log in again (their old sessions stay revoked). Reactivating an
 * ACTIVE user changes nothing and writes no audit row. Returns whether the status changed.
 */
export async function reactivateUser(
  prisma: PrismaClient,
  input: Omit<SuspendUserInput, 'reason'> & { reason?: string | undefined },
): Promise<boolean> {
  return runTransaction(prisma, async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: input.userId },
      select: { id: true, status: true },
    });
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
    if (user.status === 'ACTIVE') return false;
    await tx.user.update({ where: { id: user.id }, data: { status: 'ACTIVE' } });
    await recordAudit(tx, {
      actorUserId: input.actorUserId,
      action: 'user.reactivate',
      entityType: 'User',
      entityId: user.id,
      metadata: {
        previousStatus: user.status,
        ...(input.reason ? { reason: input.reason.slice(0, 200) } : {}),
      },
      ...(input.meta ? { meta: input.meta } : {}),
    });
    return true;
  });
}
