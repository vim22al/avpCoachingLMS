import { afterAll, beforeEach, describe, expect, it } from 'vitest';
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
  signedInAgent,
  type Agent,
} from './helpers/auth.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

const { app, emails, prisma } = buildTestAppWithDeps();
const emailFor = emailFactory('account');
const usedEmails: string[] = [];
const NEW_PASSWORD = 'a brand new passphrase';

async function student(label: string) {
  const email = emailFor(label);
  usedEmails.push(email);
  const user = await createTestUser(prisma, { email, name: 'Account Student' });
  return { email, user };
}

async function send(
  agent: Agent,
  method: 'patch' | 'post' | 'delete',
  path: string,
  body?: object,
) {
  const token = await fetchCsrfToken(agent);
  const req = agent[method](`${API}${path}`).set('X-CSRF-Token', token);
  return body === undefined ? req : req.send(body);
}

interface SessionRow {
  id: string;
  deviceLabel: string;
  ipApprox: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}
interface DeviceRow {
  id: string;
  label: string;
  activeSessions: number;
  current: boolean;
}

async function listSessions(agent: Agent): Promise<SessionRow[]> {
  return (expectStatus(await agent.get(`${API}/me/sessions`), 200).body as { data: SessionRow[] })
    .data;
}
async function listDevices(agent: Agent): Promise<DeviceRow[]> {
  return (expectStatus(await agent.get(`${API}/me/devices`), 200).body as { data: DeviceRow[] })
    .data;
}

beforeEach(() => emails.clear());
afterAll(async () => {
  await deleteTestUsers(prisma, usedEmails);
  await disconnectTestPrisma();
});

describe('/me access', () => {
  it('rejects anonymous visitors on every /me route', async () => {
    const agent = newAgent(app);
    for (const path of ['/me/profile', '/me/sessions', '/me/devices']) {
      const res = await agent.get(`${API}${path}`);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    }
    const token = await fetchCsrfToken(agent);
    const patch = await agent
      .patch(`${API}/me/profile`)
      .set('X-CSRF-Token', token)
      .send({ name: 'X' });
    expect(patch.status).toBe(401);
  });

  it('requires a CSRF token on every mutation', async () => {
    const { email } = await student('csrf');
    const agent = await signedInAgent(app, email);
    const [session] = await listSessions(agent);
    const [device] = await listDevices(agent);
    // Built lazily: a supertest request starts as soon as it is created and awaited.
    const attempts = [
      () => agent.patch(`${API}/me/profile`).send({ name: 'Changed' }),
      () =>
        agent
          .post(`${API}/me/password`)
          .send({ currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD }),
      () => agent.delete(`${API}/me/sessions/${session?.id ?? ''}`),
      () => agent.delete(`${API}/me/devices/${device?.id ?? ''}`),
    ];
    for (const attempt of attempts) {
      const res = await attempt();
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('CSRF_INVALID');
    }
    // Nothing changed.
    expect(await listSessions(agent)).toHaveLength(1);
    expect((await loginAgent(newAgent(app), email)).status).toBe(200);
  });
});

describe('profile', () => {
  it('reads and updates name and phone', async () => {
    const { email, user } = await student('profile');
    const agent = await signedInAgent(app, email);

    const initial = expectStatus(await agent.get(`${API}/me/profile`), 200);
    expect(initial.body.data.user).toEqual({
      id: user.id,
      name: 'Account Student',
      email,
      role: 'STUDENT',
      emailVerified: true,
      phone: null,
      announcementEmails: true,
    });

    const updated = expectStatus(
      await send(agent, 'patch', '/me/profile', { name: '  Renamed  ', phone: '+91 98765 43210' }),
      200,
    );
    expect(updated.body.data.user).toMatchObject({ name: 'Renamed', phone: '+91 98765 43210' });
    expect((await agent.get(`${API}/auth/me`)).body.data.user.name).toBe('Renamed');

    const cleared = expectStatus(await send(agent, 'patch', '/me/profile', { phone: '' }), 200);
    expect(cleared.body.data.user.phone).toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'user.profile_update', entityId: user.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit?.metadata).toEqual({ fields: ['name', 'phone'] });
  });

  it('is strict: role, email and unknown keys are rejected and nothing changes', async () => {
    const { email, user } = await student('profile-strict');
    const agent = await signedInAgent(app, email);
    for (const body of [
      { name: 'X', role: 'ADMIN' },
      { email: 'other@example.test' },
      { emailVerified: true },
      {},
      { phone: 'call me' },
    ]) {
      const res = await send(agent, 'patch', '/me/profile', body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(unchanged).toMatchObject({ role: 'STUDENT', email, name: 'Account Student' });
  });
});

describe('POST /me/password', () => {
  it('changes the password, revokes other sessions only and sends a notice', async () => {
    const { email, user } = await student('password');
    const current = await signedInAgent(app, email);
    const other = await signedInAgent(app, email);

    const res = await send(current, 'post', '/me/password', {
      currentPassword: TEST_PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(204);

    expect((await current.get(`${API}/auth/me`)).body.data.user?.id).toBe(user.id);
    expect((await other.get(`${API}/auth/me`)).body.data.user).toBeNull();
    const sessions = await prisma.userSession.findMany({ where: { userId: user.id } });
    expect(sessions.filter((s) => s.revokedAt === null)).toHaveLength(1);
    expect(sessions.find((s) => s.revokedAt !== null)?.revokedReason).toBe('PASSWORD_CHANGED');

    expect(emails.to(email).map((m) => m.subject)).toEqual([
      expect.stringMatching(/password was changed/),
    ]);
    expect((await loginAgent(newAgent(app), email)).body.error.code).toBe('INVALID_CREDENTIALS');
    expect((await loginAgent(newAgent(app), email, NEW_PASSWORD)).status).toBe(200);
  });

  it('rejects a wrong current password without changing anything', async () => {
    const { email, user } = await student('password-wrong');
    const agent = await signedInAgent(app, email);
    await signedInAgent(app, email);

    const res = await send(agent, 'post', '/me/password', {
      currentPassword: 'not my password at all',
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual([
      { path: 'currentPassword', message: 'Current password is incorrect' },
    ]);
    expect(await prisma.userSession.count({ where: { userId: user.id, revokedAt: null } })).toBe(2);
    expect(emails.sent).toHaveLength(0);
    // The old password still works (on a device that is already signed in).
    expect((await loginAgent(agent, email)).status).toBe(200);
  });

  it('applies the password policy to the new password', async () => {
    const { email } = await student('password-policy');
    const agent = await signedInAgent(app, email);
    for (const newPassword of ['short', 'qwertyuiop', TEST_PASSWORD]) {
      const res = await send(agent, 'post', '/me/password', {
        currentPassword: TEST_PASSWORD,
        newPassword,
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });
});

describe('sessions', () => {
  it('lists live sessions with a coarse IP and marks the current one', async () => {
    const { email } = await student('sessions');
    const first = await signedInAgent(app, email);
    await signedInAgent(app, email);

    const sessions = await listSessions(first);
    expect(sessions).toHaveLength(2);
    for (const session of sessions) {
      expect(Object.keys(session).sort()).toEqual(
        ['createdAt', 'current', 'deviceLabel', 'id', 'ipApprox', 'lastSeenAt'].sort(),
      );
      expect(session.deviceLabel).toBe('Chrome on Windows');
      // supertest connects over loopback: 127.0.0.x or a masked IPv6 prefix, never the full IP.
      expect(session.ipApprox).toMatch(/^(127\.0\.0\.x|0:0:0::\/48)$/);
    }
    expect(sessions.filter((session) => session.current)).toHaveLength(1);
    expect(JSON.stringify(sessions)).not.toMatch(/tokenHash|csrfSecret|userAgent|ipAddress/);
  });

  it('revokes another own session and signs the caller out when revoking the current one', async () => {
    const { email } = await student('sessions-revoke');
    const main = await signedInAgent(app, email);
    const other = await signedInAgent(app, email);
    const sessions = await listSessions(main);
    const currentId = sessions.find((s) => s.current)?.id ?? '';
    const otherId = sessions.find((s) => !s.current)?.id ?? '';

    expectStatus(await send(main, 'delete', `/me/sessions/${otherId}`), 204);
    expect((await other.get(`${API}/auth/me`)).body.data.user).toBeNull();
    expect(await listSessions(main)).toHaveLength(1);

    // Already revoked → 404.
    expect((await send(main, 'delete', `/me/sessions/${otherId}`)).status).toBe(404);

    const self = await send(main, 'delete', `/me/sessions/${currentId}`);
    expect(self.status).toBe(204);
    expect(cookieLine(self, 'sid')).toMatch(/^sid=;/);
    expect((await main.get(`${API}/auth/me`)).body.data.user).toBeNull();
  });
});

describe('devices', () => {
  it('lists signed-in devices and revoking one frees a device-limit slot', async () => {
    const { email } = await student('devices');
    const main = await signedInAgent(app, email);
    const tablet = await signedInAgent(app, email);
    const blocked = await loginAgent(newAgent(app), email);
    expect(blocked.body.error.code).toBe('DEVICE_LIMIT_REACHED');

    const devices = await listDevices(main);
    expect(devices).toHaveLength(2);
    expect(devices.filter((device) => device.current)).toHaveLength(1);
    expect(devices.every((device) => device.activeSessions === 1)).toBe(true);
    const tabletId = devices.find((device) => !device.current)?.id ?? '';

    expectStatus(await send(main, 'delete', `/me/devices/${tabletId}`), 204);
    expect((await tablet.get(`${API}/auth/me`)).body.data.user).toBeNull();
    expect(await listDevices(main)).toHaveLength(1);
    expect((await send(main, 'delete', `/me/devices/${tabletId}`)).status).toBe(404);

    expect((await loginAgent(newAgent(app), email)).status).toBe(200);
  });

  it('signs the caller out when revoking the current device', async () => {
    const { email } = await student('devices-self');
    const agent = await signedInAgent(app, email);
    const [device] = await listDevices(agent);
    const res = await send(agent, 'delete', `/me/devices/${device?.id ?? ''}`);
    expect(res.status).toBe(204);
    expect(cookieLine(res, 'sid')).toMatch(/^sid=;/);
    expect((await agent.get(`${API}/auth/me`)).body.data.user).toBeNull();
  });
});

describe('student isolation', () => {
  it("student B cannot see or revoke A's sessions or devices (404)", async () => {
    const a = await student('isolation-a');
    const b = await student('isolation-b');
    const agentA = await signedInAgent(app, a.email);
    const agentB = await signedInAgent(app, b.email);
    const [sessionA] = await listSessions(agentA);
    const [deviceA] = await listDevices(agentA);

    const sessionsB = await listSessions(agentB);
    expect(sessionsB.map((s) => s.id)).not.toContain(sessionA?.id);
    expect((await listDevices(agentB)).map((d) => d.id)).not.toContain(deviceA?.id);

    const revokeSession = await send(agentB, 'delete', `/me/sessions/${sessionA?.id ?? ''}`);
    expect(revokeSession.status).toBe(404);
    expect(revokeSession.body.error.code).toBe('NOT_FOUND');
    const revokeDevice = await send(agentB, 'delete', `/me/devices/${deviceA?.id ?? ''}`);
    expect(revokeDevice.status).toBe(404);
    expect(revokeDevice.body.error.code).toBe('NOT_FOUND');

    // The same response as for an id that does not exist at all.
    const unknown = await send(
      agentB,
      'delete',
      '/me/sessions/00000000-0000-7000-8000-000000000000',
    );
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.message).toBe(revokeSession.body.error.message);

    // A is still signed in.
    expect((await agentA.get(`${API}/auth/me`)).body.data.user?.id).toBe(a.user.id);
  });
});
