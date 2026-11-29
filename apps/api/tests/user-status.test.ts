import { randomBytes } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { suspendUser } from '../src/modules/users/user-status.service.js';
import {
  API,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  loginAgent,
  newAgent,
  signedInAgent,
} from './helpers/auth.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

const { app, prisma } = buildTestAppWithDeps();
const emailFor = emailFactory('status');
const usedEmails: string[] = [];

afterAll(async () => {
  await deleteTestUsers(prisma, usedEmails);
  await disconnectTestPrisma();
});

describe('suspendUser', () => {
  it('suspends the user, revokes every session and blocks further logins', async () => {
    const email = emailFor('suspend');
    const adminEmail = emailFor('suspend-admin');
    usedEmails.push(email, adminEmail);
    const user = await createTestUser(prisma, { email });
    const admin = await createTestUser(prisma, { email: adminEmail, role: 'ADMIN' });
    const first = await signedInAgent(app, email);
    await signedInAgent(app, email);
    // One-time links sent before the suspension (one unused per kind, one already used).
    const token = () => randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 30 * 60_000);
    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: token(), expiresAt },
    });
    const used = await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: token(), expiresAt, usedAt: new Date() },
    });
    await prisma.deviceResetToken.create({
      data: { userId: user.id, tokenHash: token(), expiresAt },
    });
    await prisma.emailVerificationToken.create({
      data: { userId: user.id, tokenHash: token(), expiresAt },
    });

    const revoked = await suspendUser(prisma, {
      userId: user.id,
      actorUserId: admin.id,
      reason: 'Chargeback',
    });
    expect(revoked).toBe(2);

    const sessions = await prisma.userSession.findMany({ where: { userId: user.id } });
    expect(sessions.every((s) => s.revokedAt !== null && s.revokedReason === 'SUSPENDED')).toBe(
      true,
    );
    expect((await first.get(`${API}/me/sessions`)).body.error.code).toBe('SESSION_EXPIRED');
    expect((await first.get(`${API}/auth/me`)).body.data.user).toBeNull();
    expect((await loginAgent(newAgent(app), email)).body.error.code).toBe('ACCOUNT_SUSPENDED');
    // Unused one-time links are gone; the used one stays as history.
    expect(
      await prisma.passwordResetToken.findMany({
        where: { userId: user.id },
        select: { id: true },
      }),
    ).toEqual([{ id: used.id }]);
    expect(await prisma.deviceResetToken.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.emailVerificationToken.count({ where: { userId: user.id } })).toBe(0);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'user.suspend', entityId: user.id },
    });
    expect(audit.actorUserId).toBe(admin.id);
    expect(audit.metadata).toEqual({
      previousStatus: 'ACTIVE',
      revokedSessions: 2,
      reason: 'Chargeback',
    });

    // Repeating it is harmless.
    expect(await suspendUser(prisma, { userId: user.id, actorUserId: admin.id })).toBe(0);
  });

  it('throws NOT_FOUND for an unknown user', async () => {
    await expect(
      suspendUser(prisma, { userId: 'no-such-user', actorUserId: null }),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});
