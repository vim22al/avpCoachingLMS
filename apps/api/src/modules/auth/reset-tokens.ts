import type { Prisma } from '../../generated/prisma/client.js';
import { lockUserRow } from '../../lib/transaction.js';
import { generateToken, hashToken } from './tokens.js';

/** Password-reset and device-reset links expire after 30 minutes (docs/SECURITY.md §2). */
export const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

export type ResetTokenKind = 'passwordReset' | 'deviceReset';

/** What a claimed token proves: the owner of this user's mailbox clicked the link. */
export interface ClaimedResetToken {
  userId: string;
}

// The two tables have the same shape; this narrows each Prisma delegate to what is used here.
interface ResetTokenDelegate {
  deleteMany(args: { where: { userId: string; usedAt: null } }): Promise<unknown>;
  create(args: { data: { userId: string; tokenHash: string; expiresAt: Date } }): Promise<unknown>;
  findUnique(args: {
    where: { tokenHash: string };
    select: { id: true; userId: true; expiresAt: true; usedAt: true };
  }): Promise<{ id: string; userId: string; expiresAt: Date; usedAt: Date | null } | null>;
  updateMany(args: {
    where: { id: string; usedAt: null };
    data: { usedAt: Date };
  }): Promise<{ count: number }>;
}

function delegate(db: Prisma.TransactionClient, kind: ResetTokenKind): ResetTokenDelegate {
  return kind === 'passwordReset' ? db.passwordResetToken : db.deviceResetToken;
}

/**
 * Issues a single-use reset token (32 bytes; only its SHA-256 is stored). The user's older
 * unused tokens of the same kind are deleted first, so only the newest emailed link works.
 * Run inside `runTransaction`: the user row is locked first, so concurrent requests for one
 * user are serialised. Returns the raw token for the link.
 */
export async function issueResetToken(
  tx: Prisma.TransactionClient,
  kind: ResetTokenKind,
  userId: string,
): Promise<string> {
  const token = generateToken();
  const tokens = delegate(tx, kind);
  await lockUserRow(tx, userId);
  await tokens.deleteMany({ where: { userId, usedAt: null } });
  await tokens.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
    },
  });
  return token;
}

/**
 * Marks a reset token used and returns its user, or null when the token is unknown, already
 * used or expired. The claim is a conditional update, so of two concurrent uses only one wins;
 * call it inside the `runTransaction` that performs the action so a failure releases the token.
 * The user row is locked before the claim, so every later write of the action (user update,
 * session revocation) runs without lock-order deadlocks against other uses for the same user.
 */
export async function claimResetToken(
  tx: Prisma.TransactionClient,
  kind: ResetTokenKind,
  token: string,
): Promise<ClaimedResetToken | null> {
  const tokens = delegate(tx, kind);
  const record = await tokens.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, userId: true, expiresAt: true, usedAt: true },
  });
  const now = new Date();
  if (!record || record.usedAt !== null || record.expiresAt <= now) return null;
  await lockUserRow(tx, record.userId);
  const claimed = await tokens.updateMany({
    where: { id: record.id, usedAt: null },
    data: { usedAt: now },
  });
  if (claimed.count === 0) return null;
  // Any other unused link of this kind is now pointless.
  await tokens.deleteMany({ where: { userId: record.userId, usedAt: null } });
  return { userId: record.userId };
}
