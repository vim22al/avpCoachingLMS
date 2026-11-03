import type { Prisma } from '../../generated/prisma/client.js';
import { lockUserRow } from '../../lib/transaction.js';
import { generateToken, hashToken } from './tokens.js';

export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Inserts a new email verification token (single-use, 24 h; docs/SECURITY.md §2) and returns
 * the raw token for the link; only its SHA-256 is stored. Used as is for a brand-new user, who
 * has no older tokens to retire.
 */
export async function createEmailVerificationToken(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<string> {
  const token = generateToken();
  await tx.emailVerificationToken.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
    },
  });
  return token;
}

/**
 * Replaces the user's unused verification tokens with a new one, so only the newest emailed
 * link works. Run inside `runTransaction`: the user row is locked first, so two resends of one
 * user are serialised instead of racing on the delete + insert.
 */
export async function issueEmailVerificationToken(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<string> {
  await lockUserRow(tx, userId);
  await tx.emailVerificationToken.deleteMany({ where: { userId, usedAt: null } });
  return createEmailVerificationToken(tx, userId);
}
