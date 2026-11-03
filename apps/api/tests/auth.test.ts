import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashToken } from '../src/modules/auth/tokens.js';
import {
  API,
  TEST_PASSWORD,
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
const emailFor = emailFactory('auth');
const usedEmails: string[] = [];
function email(label: string): string {
  const address = emailFor(label);
  usedEmails.push(address);
  return address;
}

beforeEach(() => emails.clear());
afterAll(async () => {
  await deleteTestUsers(prisma, usedEmails);
  await disconnectTestPrisma();
});

describe('POST /auth/register', () => {
  it('creates an unverified student, sends a verification email and does not sign in', async () => {
    const address = email('register');
    const res = await postWithCsrf(newAgent(app), '/auth/register', {
      name: '  New Student ',
      email: address.toUpperCase(),
      password: TEST_PASSWORD,
    });

    expect(res.status).toBe(201);
    expect(res.body.data.user).toEqual({
      id: expect.any(String),
      name: 'New Student',
      email: address,
      role: 'STUDENT',
      emailVerified: false,
    });
    expect(cookieLine(res, 'sid')).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|argon2/);

    const user = await prisma.user.findUniqueOrThrow({ where: { email: address } });
    expect(user).toMatchObject({ role: 'STUDENT', status: 'ACTIVE', emailVerifiedAt: null });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);

    const sent = emails.to(address);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.subject).toMatch(/confirm your email/i);
    expect(sent[0]?.text).toContain('http://localhost:5173/verify-email#token=');
    // The registrant's typed name never reaches the (unproven) inbox.
    expect(sent[0]?.text).not.toContain('New Student');

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'user.register', entityId: user.id },
    });
    expect(audit).not.toBeNull();
  });

  it('records the verification email in the outbox without the token', async () => {
    const address = email('outbox');
    await postWithCsrf(newAgent(app), '/auth/register', {
      name: 'Outbox',
      email: address,
      password: TEST_PASSWORD,
    }).then((res) => expectStatus(res, 201));
    const token = tokenFromEmail(emails.to(address)[0]!.text);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: address } });
    const notification = await prisma.notification.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(notification).toMatchObject({ template: 'auth.verify-email', status: 'SENT' });
    expect(JSON.stringify(notification)).not.toContain(token);
  });

  it('returns 409 CONFLICT for an already registered email (D8)', async () => {
    const address = email('duplicate');
    await createTestUser(prisma, { email: address });

    const res = await postWithCsrf(newAgent(app), '/auth/register', {
      name: 'Again',
      email: ` ${address.toUpperCase()} `,
      password: TEST_PASSWORD,
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(res.body.error.message).toMatch(/already registered/);
    expect(emails.sent).toHaveLength(0);
  });

  it.each([
    ['role', { role: 'ADMIN' }],
    ['status', { status: 'ACTIVE' }],
    ['emailVerifiedAt', { emailVerifiedAt: '2026-01-01T00:00:00Z' }],
  ])('rejects an unknown %s field instead of ignoring it', async (_field, extra) => {
    const address = email(`extra-${_field}`);
    const res = await postWithCsrf(newAgent(app), '/auth/register', {
      name: 'Sneaky',
      email: address,
      password: TEST_PASSWORD,
      ...extra,
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await prisma.user.count({ where: { email: address } })).toBe(0);
  });

  it('applies the password policy', async () => {
    const res = await postWithCsrf(newAgent(app), '/auth/register', {
      name: 'Weak',
      email: email('weak'),
      password: 'password123',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0]).toMatchObject({ path: 'password' });
  });
});

describe('POST /auth/login', () => {
  it('signs in, sets HttpOnly session and device cookies, and returns the user', async () => {
    const address = email('login');
    const user = await createTestUser(prisma, { email: address, name: 'Logged In' });
    const agent = newAgent(app);

    const res = await loginAgent(agent, address.toUpperCase());

    expect(res.status).toBe(200);
    expect(res.body.data.user).toEqual({
      id: user.id,
      name: 'Logged In',
      email: address,
      role: 'STUDENT',
      emailVerified: true,
    });
    const sid = cookieLine(res, 'sid');
    expect(sid).toMatch(/^sid=[A-Za-z0-9_-]{43};/);
    expect(sid).toMatch(/HttpOnly/);
    expect(sid).toMatch(/SameSite=Lax/);
    expect(sid).toMatch(/Path=\//);
    // Plain-http development: Secure would make the browser drop the cookie.
    expect(sid).not.toMatch(/Secure/);
    expect(cookieLine(res, 'did')).toMatch(/^did=[A-Za-z0-9_-]{43};.*HttpOnly/);

    // Only the SHA-256 of the token is stored.
    const rawToken = /^sid=([^;]+)/.exec(sid!)![1]!;
    const session = await prisma.userSession.findUniqueOrThrow({
      where: { tokenHash: hashToken(rawToken) },
    });
    expect(session).toMatchObject({ userId: user.id, revokedAt: null });
    expect(session.userAgent).toContain('Chrome');
    const device = await prisma.userDevice.findUniqueOrThrow({
      where: { id: session.deviceId! },
    });
    expect(device.label).toBe('Chrome on Windows');
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).lastLoginAt,
    ).toBeInstanceOf(Date);

    const me = await agent.get(`${API}/auth/me`).expect(200);
    expect(me.body.data.user.id).toBe(user.id);
  });

  it('creates a new session on every login and retires the previous one', async () => {
    const address = email('relogin');
    await createTestUser(prisma, { email: address });
    const agent = newAgent(app);
    const first = await loginAgent(agent, address);
    const second = await loginAgent(agent, address);

    expect(second.status).toBe(200);
    expect(cookieLine(second, 'sid')).not.toBe(cookieLine(first, 'sid'));
    // Same browser, same device: no new did cookie.
    expect(cookieLine(second, 'did')).toBeUndefined();
    const sessions = await prisma.userSession.findMany({
      where: { user: { email: address } },
      orderBy: { createdAt: 'asc' },
    });
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({ revokedReason: 'LOGIN_REPLACED' });
    expect(sessions[1]?.revokedAt).toBeNull();
    expect(sessions[0]?.deviceId).toBe(sessions[1]?.deviceId);
  });

  it('returns the same generic error for a wrong password and an unknown email', async () => {
    const address = email('wrong-password');
    await createTestUser(prisma, { email: address });

    const wrongPassword = await loginAgent(newAgent(app), address, 'not the right password');
    const unknownEmail = await loginAgent(newAgent(app), email('nobody'), TEST_PASSWORD);

    for (const res of [wrongPassword, unknownEmail]) {
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(cookieLine(res, 'sid')).toBeUndefined();
    }
    expect(wrongPassword.body.error.message).toBe(unknownEmail.body.error.message);
    const failures = await prisma.auditLog.count({
      where: { action: 'auth.login_failed', actor: { email: address } },
    });
    expect(failures).toBe(1);
  });

  it('refuses a suspended account (after checking the password)', async () => {
    const address = email('suspended');
    await createTestUser(prisma, { email: address, status: 'SUSPENDED' });

    const wrong = await loginAgent(newAgent(app), address, 'not the right password');
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');

    const res = await loginAgent(newAgent(app), address);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
    expect(cookieLine(res, 'sid')).toBeUndefined();
  });

  it('rejects unknown body fields', async () => {
    const res = await postWithCsrf(newAgent(app), '/auth/login', {
      email: email('x'),
      password: TEST_PASSWORD,
      remember: true,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('POST /auth/logout', () => {
  it('revokes the session server-side and clears the cookie', async () => {
    const address = email('logout');
    await createTestUser(prisma, { email: address });
    const agent = newAgent(app);
    const login = await loginAgent(agent, address);
    const sidCookie = /^(sid=[^;]+)/.exec(cookieLine(login, 'sid')!)![1]!;

    const res = await postWithCsrf(agent, '/auth/logout');
    expect(res.status).toBe(204);
    expect(cookieLine(res, 'sid')).toMatch(/^sid=;.*Expires=Thu, 01 Jan 1970/);

    const session = await prisma.userSession.findFirstOrThrow({
      where: { user: { email: address } },
    });
    expect(session.revokedReason).toBe('LOGOUT');

    // Replaying the old cookie no longer authenticates.
    const replay = await newAgent(app).get(`${API}/auth/me`).set('Cookie', sidCookie);
    expect(replay.body.data.user).toBeNull();
  });

  it('requires a session', async () => {
    const res = await postWithCsrf(newAgent(app), '/auth/logout');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('GET /auth/me', () => {
  it('returns null for anonymous visitors', async () => {
    const res = await newAgent(app).get(`${API}/auth/me`).expect(200);
    expect(res.body).toEqual({ data: { user: null } });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('returns the signed-in user with emailVerified and nothing private', async () => {
    const address = email('me');
    await createTestUser(prisma, { email: address, verified: false });
    const agent = await signedInAgent(app, address);

    const res = await agent.get(`${API}/auth/me`).expect(200);
    expect(Object.keys(res.body.data.user as object).sort()).toEqual([
      'email',
      'emailVerified',
      'id',
      'name',
      'role',
    ]);
    expect(res.body.data.user.emailVerified).toBe(false);
    expect(res.headers.vary).toMatch(/Cookie/);
  });

  it('ignores a malformed session cookie and clears it', async () => {
    const res = await newAgent(app).get(`${API}/auth/me`).set('Cookie', 'sid=not-a-token');
    expect(res.body.data.user).toBeNull();
    expect(cookieLine(res, 'sid')).toMatch(/^sid=;/);
  });
});

describe('email verification', () => {
  async function registerAndGetToken(label: string): Promise<{ address: string; token: string }> {
    const address = email(label);
    await postWithCsrf(newAgent(app), '/auth/register', {
      name: 'Verify Me',
      email: address,
      password: TEST_PASSWORD,
    }).then((res) => expectStatus(res, 201));
    return { address, token: tokenFromEmail(emails.to(address).at(-1)!.text) };
  }

  it('verifies the email once; the token cannot be reused', async () => {
    const { address, token } = await registerAndGetToken('verify');

    const first = await postWithCsrf(newAgent(app), '/auth/verify-email', { token });
    expect(first.status).toBe(204);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: address } });
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);

    const second = await postWithCsrf(newAgent(app), '/auth/verify-email', { token });
    expect(second.status).toBe(400);
    expect(second.body.error.code).toBe('INVALID_TOKEN');

    const agent = await signedInAgent(app, address);
    const me = await agent.get(`${API}/auth/me`);
    expect(me.body.data.user.emailVerified).toBe(true);
  });

  it('rejects an expired token', async () => {
    const { address, token } = await registerAndGetToken('verify-expired');
    await prisma.emailVerificationToken.update({
      where: { tokenHash: hashToken(token) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await postWithCsrf(newAgent(app), '/auth/verify-email', { token });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
    const user = await prisma.user.findUniqueOrThrow({ where: { email: address } });
    expect(user.emailVerifiedAt).toBeNull();
  });

  it('rejects unknown and malformed tokens', async () => {
    const unknown = await postWithCsrf(newAgent(app), '/auth/verify-email', {
      token: 'A'.repeat(43),
    });
    expect(unknown.body.error.code).toBe('INVALID_TOKEN');

    const malformed = await postWithCsrf(newAgent(app), '/auth/verify-email', { token: 'abc' });
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('resend-verification issues a new link and invalidates the older one', async () => {
    const { address, token: oldToken } = await registerAndGetToken('resend');
    const agent = await signedInAgent(app, address);

    const res = await postWithCsrf(agent, '/auth/resend-verification');
    expect(res.status).toBe(204);
    const newToken = tokenFromEmail(emails.to(address).at(-1)!.text);
    expect(newToken).not.toBe(oldToken);

    const old = await postWithCsrf(newAgent(app), '/auth/verify-email', { token: oldToken });
    expect(old.body.error.code).toBe('INVALID_TOKEN');
    await postWithCsrf(newAgent(app), '/auth/verify-email', { token: newToken }).then((res) =>
      expectStatus(res, 204),
    );
  });

  it('resend-verification sends nothing for an already verified user', async () => {
    const address = email('resend-verified');
    await createTestUser(prisma, { email: address });
    const agent = await signedInAgent(app, address);

    await postWithCsrf(agent, '/auth/resend-verification').then((res) => expectStatus(res, 204));
    expect(emails.to(address)).toHaveLength(0);
  });

  it('resend-verification requires a session', async () => {
    const res = await postWithCsrf(newAgent(app), '/auth/resend-verification');
    expect(res.status).toBe(401);
  });
});

describe('GET /auth/csrf', () => {
  it('returns an anonymous token bound to an HttpOnly cookie, stable for that cookie', async () => {
    const agent = newAgent(app);
    const first = await agent.get(`${API}/auth/csrf`).expect(200);
    expect(cookieLine(first, 'acsrf')).toMatch(/HttpOnly; SameSite=Lax/);
    expect(await fetchCsrfToken(agent)).toBe(first.body.data.csrfToken);
  });

  it('returns a different, session-bound token after login', async () => {
    const address = email('csrf-rotate');
    await createTestUser(prisma, { email: address });
    const agent = newAgent(app);
    const anonymous = await fetchCsrfToken(agent);
    await loginAgent(agent, address);
    expect(await fetchCsrfToken(agent)).not.toBe(anonymous);
  });
});
