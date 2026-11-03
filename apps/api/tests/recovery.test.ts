import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { RESET_TOKEN_TTL_MS } from '../src/modules/auth/reset-tokens.js';
import { hashToken } from '../src/modules/auth/tokens.js';
import { settleBackgroundTasks } from '../src/utils/background-tasks.js';
import {
  API,
  cookieLine,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  fetchCsrfToken,
  loginAgent,
  newAgent,
  postWithCsrf,
  signedInAgent,
  tokenFromEmail,
} from './helpers/auth.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

const { app, emails, prisma } = buildTestAppWithDeps();
const emailFor = emailFactory('recovery');
const usedEmails: string[] = [];
const NEW_PASSWORD = 'a brand new passphrase';

async function student(label: string, options: { verified?: boolean } = {}) {
  const email = emailFor(label);
  usedEmails.push(email);
  const user = await createTestUser(prisma, { email, ...options });
  return { email, user };
}

/** Requests a link and returns the token from the email that arrives. */
async function requestLink(
  path: '/auth/forgot-password' | '/auth/device-reset/request',
  email: string,
): Promise<string> {
  expectStatus(await postWithCsrf(newAgent(app), path, { email }), 204);
  await settleBackgroundTasks();
  const sent = emails.to(email).at(-1);
  if (!sent) throw new Error(`No email sent to ${email}`);
  return tokenFromEmail(sent.text);
}

async function liveSessionCount(userId: string): Promise<number> {
  return prisma.userSession.count({ where: { userId, revokedAt: null } });
}

beforeEach(() => emails.clear());
afterAll(async () => {
  await deleteTestUsers(prisma, usedEmails);
  await disconnectTestPrisma();
});

describe('POST /auth/forgot-password', () => {
  it('emails a 30-minute reset link to a known account and stores only the token hash', async () => {
    const { email, user } = await student('forgot-known');
    const res = await postWithCsrf(newAgent(app), '/auth/forgot-password', {
      email: `  ${email.toUpperCase()} `,
    });
    expect(res.status).toBe(204);
    await settleBackgroundTasks();

    const sent = emails.to(email);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain('http://localhost:5173/reset-password#token=');
    const token = tokenFromEmail(sent[0]?.text ?? '');

    const stored = await prisma.passwordResetToken.findFirstOrThrow({ where: { userId: user.id } });
    expect(stored.tokenHash).toBe(hashToken(token));
    expect(stored.tokenHash).not.toContain(token);
    const ttl = stored.expiresAt.getTime() - stored.createdAt.getTime();
    expect(Math.abs(ttl - RESET_TOKEN_TTL_MS)).toBeLessThan(5_000);

    // The outbox row keeps no link (docs/DATABASE.md: never raw one-time tokens).
    const notification = await prisma.notification.findFirstOrThrow({
      where: { userId: user.id, template: 'auth.password-reset' },
    });
    expect(JSON.stringify(notification.payload)).not.toContain(token);
  });

  it('answers 204 for an unknown email and sends nothing', async () => {
    const res = await postWithCsrf(newAgent(app), '/auth/forgot-password', {
      email: emailFor('nobody'),
    });
    expect(res.status).toBe(204);
    await settleBackgroundTasks();
    expect(emails.sent).toHaveLength(0);
  });

  it('sends nothing to a suspended account (still 204)', async () => {
    const email = emailFor('forgot-suspended');
    usedEmails.push(email);
    await createTestUser(prisma, { email, status: 'SUSPENDED' });
    expectStatus(await postWithCsrf(newAgent(app), '/auth/forgot-password', { email }), 204);
    await settleBackgroundTasks();
    expect(emails.sent).toHaveLength(0);
  });

  it('validates the body and requires a CSRF token', async () => {
    const agent = newAgent(app);
    const bad = await postWithCsrf(agent, '/auth/forgot-password', { email: 'not-an-email' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');

    const noCsrf = await agent
      .post(`${API}/auth/forgot-password`)
      .send({ email: emailFor('csrf') });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe('CSRF_INVALID');
  });
});

describe('POST /auth/reset-password', () => {
  it('sets the new password, revokes every session and sends a password-changed notice', async () => {
    const { email, user } = await student('reset-ok', { verified: false });
    const laptop = await signedInAgent(app, email);
    await signedInAgent(app, email);
    expect(await liveSessionCount(user.id)).toBe(2);

    const token = await requestLink('/auth/forgot-password', email);
    emails.clear();
    // Reset from the signed-in laptop: its own session goes too, and the cookie is cleared.
    const res = await postWithCsrf(laptop, '/auth/reset-password', {
      token,
      password: NEW_PASSWORD,
    });
    expect(res.status).toBe(204);
    expect(cookieLine(res, 'sid')).toMatch(/^sid=;/);

    expect(await liveSessionCount(user.id)).toBe(0);
    const revoked = await prisma.userSession.findMany({ where: { userId: user.id } });
    expect(revoked.every((session) => session.revokedReason === 'PASSWORD_RESET')).toBe(true);
    expect((await laptop.get(`${API}/auth/me`)).body.data.user).toBeNull();

    const notice = emails.to(email);
    expect(notice).toHaveLength(1);
    expect(notice[0]?.subject).toMatch(/password was changed/);

    // The link proved the mailbox, so the email is now verified.
    const updated = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updated.emailVerifiedAt).not.toBeNull();
    expect(updated.passwordHash).toMatch(/^\$argon2id\$/);

    expect((await loginAgent(newAgent(app), email)).body.error.code).toBe('INVALID_CREDENTIALS');
    expect((await loginAgent(newAgent(app), email, NEW_PASSWORD)).status).toBe(200);

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'auth.password_reset', entityId: user.id },
    });
    expect(audit?.metadata).toEqual({ revokedSessions: 2 });
    expect(JSON.stringify(audit)).not.toContain(token);
  });

  it('is single-use', async () => {
    const { email } = await student('reset-once');
    const token = await requestLink('/auth/forgot-password', email);
    const agent = newAgent(app);
    expectStatus(
      await postWithCsrf(agent, '/auth/reset-password', { token, password: NEW_PASSWORD }),
      204,
    );
    const again = await postWithCsrf(agent, '/auth/reset-password', {
      token,
      password: 'yet another passphrase',
    });
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('INVALID_TOKEN');
    expect((await loginAgent(newAgent(app), email, NEW_PASSWORD)).status).toBe(200);
  });

  it('rejects an expired token', async () => {
    const { email, user } = await student('reset-expired');
    const token = await requestLink('/auth/forgot-password', email);
    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await postWithCsrf(newAgent(app), '/auth/reset-password', {
      token,
      password: NEW_PASSWORD,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
    expect((await loginAgent(newAgent(app), email)).status).toBe(200);
  });

  it('invalidates older links when a new one is requested', async () => {
    const { email } = await student('reset-newest');
    const older = await requestLink('/auth/forgot-password', email);
    const newer = await requestLink('/auth/forgot-password', email);
    expect(newer).not.toBe(older);

    const agent = newAgent(app);
    const stale = await postWithCsrf(agent, '/auth/reset-password', {
      token: older,
      password: NEW_PASSWORD,
    });
    expect(stale.body.error.code).toBe('INVALID_TOKEN');
    expectStatus(
      await postWithCsrf(agent, '/auth/reset-password', { token: newer, password: NEW_PASSWORD }),
      204,
    );
  });

  it('applies the password policy and keeps the token usable after a rejected password', async () => {
    const { email } = await student('reset-policy');
    const token = await requestLink('/auth/forgot-password', email);
    const agent = newAgent(app);
    for (const password of ['short', 'password123']) {
      const res = await postWithCsrf(agent, '/auth/reset-password', { token, password });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expectStatus(
      await postWithCsrf(agent, '/auth/reset-password', { token, password: NEW_PASSWORD }),
      204,
    );
  });

  it('rejects unknown tokens, extra keys and requests without CSRF', async () => {
    const agent = newAgent(app);
    const unknown = await postWithCsrf(agent, '/auth/reset-password', {
      token: 'A'.repeat(43),
      password: NEW_PASSWORD,
    });
    expect(unknown.body.error.code).toBe('INVALID_TOKEN');

    const extra = await postWithCsrf(agent, '/auth/reset-password', {
      token: 'A'.repeat(43),
      password: NEW_PASSWORD,
      email: 'x@example.test',
    });
    expect(extra.body.error.code).toBe('VALIDATION_ERROR');

    const noCsrf = await agent
      .post(`${API}/auth/reset-password`)
      .send({ token: 'A'.repeat(43), password: NEW_PASSWORD });
    expect(noCsrf.body.error.code).toBe('CSRF_INVALID');
  });
});

describe('device reset', () => {
  it('recovers from DEVICE_LIMIT_REACHED: request, confirm, then log in on the new device', async () => {
    const { email, user } = await student('device-e2e');
    const first = await signedInAgent(app, email);
    await signedInAgent(app, email);
    const newPhone = newAgent(app);
    const blocked = await loginAgent(newPhone, email);
    expect(blocked.body.error.code).toBe('DEVICE_LIMIT_REACHED');

    // The new device asks for the link (the anonymous CSRF token is enough).
    expectStatus(await postWithCsrf(newPhone, '/auth/device-reset/request', { email }), 204);
    await settleBackgroundTasks();
    const sent = emails.to(email);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain('http://localhost:5173/device-reset#token=');
    const token = tokenFromEmail(sent[0]?.text ?? '');

    expectStatus(await postWithCsrf(newPhone, '/auth/device-reset/confirm', { token }), 204);

    expect(await liveSessionCount(user.id)).toBe(0);
    const devices = await prisma.userDevice.findMany({ where: { userId: user.id } });
    expect(devices).toHaveLength(2);
    expect(devices.every((device) => device.revokedAt !== null)).toBe(true);
    expect((await first.get(`${API}/auth/me`)).body.data.user).toBeNull();

    expect((await loginAgent(newPhone, email)).status).toBe(200);
    expect(
      await prisma.auditLog.count({ where: { action: 'auth.device_reset', entityId: user.id } }),
    ).toBe(1);
  });

  it('is single-use, expires, and only the newest link works', async () => {
    const { email, user } = await student('device-token');
    const agent = newAgent(app);
    const older = await requestLink('/auth/device-reset/request', email);
    const newer = await requestLink('/auth/device-reset/request', email);

    const stale = await postWithCsrf(agent, '/auth/device-reset/confirm', { token: older });
    expect(stale.body.error.code).toBe('INVALID_TOKEN');
    expectStatus(await postWithCsrf(agent, '/auth/device-reset/confirm', { token: newer }), 204);
    const reused = await postWithCsrf(agent, '/auth/device-reset/confirm', { token: newer });
    expect(reused.status).toBe(400);
    expect(reused.body.error.code).toBe('INVALID_TOKEN');

    const expired = await requestLink('/auth/device-reset/request', email);
    await prisma.deviceResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const late = await postWithCsrf(agent, '/auth/device-reset/confirm', { token: expired });
    expect(late.body.error.code).toBe('INVALID_TOKEN');
  });

  it('does not touch password-reset links (separate token kinds)', async () => {
    const { email } = await student('device-separate');
    const resetToken = await requestLink('/auth/forgot-password', email);
    await requestLink('/auth/device-reset/request', email);
    // A device-reset token is not accepted as a password-reset token and vice versa.
    const agent = newAgent(app);
    const crossed = await postWithCsrf(agent, '/auth/device-reset/confirm', { token: resetToken });
    expect(crossed.body.error.code).toBe('INVALID_TOKEN');
    expectStatus(
      await postWithCsrf(agent, '/auth/reset-password', {
        token: resetToken,
        password: NEW_PASSWORD,
      }),
      204,
    );
  });

  it('answers 204 for an unknown email and sends nothing', async () => {
    const res = await postWithCsrf(newAgent(app), '/auth/device-reset/request', {
      email: emailFor('device-nobody'),
    });
    expect(res.status).toBe(204);
    await settleBackgroundTasks();
    expect(emails.sent).toHaveLength(0);
  });

  it('requires a CSRF token on request and confirm', async () => {
    const agent = newAgent(app);
    await fetchCsrfToken(agent);
    for (const [path, body] of [
      ['/auth/device-reset/request', { email: emailFor('device-csrf') }],
      ['/auth/device-reset/confirm', { token: 'A'.repeat(43) }],
    ] as const) {
      const res = await agent.post(`${API}${path}`).send(body);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('CSRF_INVALID');
    }
    await settleBackgroundTasks();
    expect(emails.sent).toHaveLength(0);
  });
});
