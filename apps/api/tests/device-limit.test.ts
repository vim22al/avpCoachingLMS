import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_DEVICE_LIMIT,
  DEVICE_LIMIT_SETTING_KEY,
} from '../src/modules/auth/device.service.js';
import {
  API,
  cookieLine,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  loginAgent,
  newAgent,
  postWithCsrf,
  signedInAgent,
} from './helpers/auth.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

const { app, prisma } = buildTestAppWithDeps();
const emailFor = emailFactory('device');
const usedEmails: string[] = [];
let originalSetting: unknown;

async function student(label: string, role: 'STUDENT' | 'ADMIN' = 'STUDENT') {
  const email = emailFor(label);
  usedEmails.push(email);
  const user = await createTestUser(prisma, { email, role });
  return { email, user };
}

async function setDeviceLimit(value: number | null): Promise<void> {
  if (value === null) {
    await prisma.siteSetting.deleteMany({ where: { key: DEVICE_LIMIT_SETTING_KEY } });
    return;
  }
  await prisma.siteSetting.upsert({
    where: { key: DEVICE_LIMIT_SETTING_KEY },
    update: { value },
    create: { key: DEVICE_LIMIT_SETTING_KEY, value },
  });
}

beforeAll(async () => {
  originalSetting = (
    await prisma.siteSetting.findUnique({ where: { key: DEVICE_LIMIT_SETTING_KEY } })
  )?.value;
  // No row: the built-in default of 2 applies.
  await setDeviceLimit(null);
});

afterAll(async () => {
  await setDeviceLimit(typeof originalSetting === 'number' ? originalSetting : null);
  await deleteTestUsers(prisma, usedEmails);
  await disconnectTestPrisma();
});

describe('device limit', () => {
  it('blocks a third device with DEVICE_LIMIT_REACHED and lists the signed-in devices', async () => {
    expect(DEFAULT_DEVICE_LIMIT).toBe(2);
    const { email } = await student('limit');
    const phone = await signedInAgent(app, email);
    await signedInAgent(app, email);

    const third = newAgent(app).set(
      'User-Agent',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
    );
    const res = await loginAgent(third, email);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DEVICE_LIMIT_REACHED');
    expect(res.body.error.devices).toHaveLength(2);
    for (const device of res.body.error.devices as { label: string; lastSeenAt: string }[]) {
      expect(Object.keys(device).sort()).toEqual(['label', 'lastSeenAt']);
      expect(device.label).toBe('Chrome on Windows');
      expect(new Date(device.lastSeenAt).toString()).not.toBe('Invalid Date');
    }
    expect(JSON.stringify(res.body)).not.toMatch(/ipAddress|127\.0\.0\.1|::1/);
    expect(res.headers['set-cookie']).toBeUndefined();

    // Logging in again on an already signed-in device is always allowed.
    expect((await loginAgent(phone, email)).status).toBe(200);
  });

  it('keeps one live session per device, even when the device cookie is copied', async () => {
    const { email, user } = await student('one-seat');
    const first = newAgent(app);
    const login = await loginAgent(first, email);
    expect(login.status).toBe(200);
    const deviceCookie = cookieLine(login, 'did');
    expect(deviceCookie).toBeDefined();

    // Another browser given the same device cookie (copied out of the first).
    const copy = newAgent(app);
    (copy as unknown as { jar: { setCookie(cookie: string): void } }).jar.setCookie(deviceCookie!);
    expect((await loginAgent(copy, email)).status).toBe(200);

    const sessions = await prisma.userSession.findMany({
      where: { userId: user.id, revokedAt: null },
    });
    expect(sessions).toHaveLength(1);
    expect(await prisma.userDevice.count({ where: { userId: user.id } })).toBe(1);
    // The first browser has been signed out.
    expect((await first.get(`${API}/auth/me`)).body.data.user).toBeNull();
    expect((await copy.get(`${API}/auth/me`)).body.data.user).not.toBeNull();
  });

  it('frees a slot when a device signs out', async () => {
    const { email } = await student('recover');
    await signedInAgent(app, email);
    const second = await signedInAgent(app, email);
    const third = newAgent(app);
    expect((await loginAgent(third, email)).status).toBe(403);

    expect((await postWithCsrf(second, '/auth/logout')).status).toBe(204);
    expect((await loginAgent(third, email)).status).toBe(200);
  });

  it('does not count devices whose sessions have all expired', async () => {
    const { email, user } = await student('expired');
    await signedInAgent(app, email);
    await signedInAgent(app, email);
    await prisma.userSession.updateMany({
      where: { userId: user.id },
      data: { idleExpiresAt: new Date(Date.now() - 1000) },
    });
    expect((await loginAgent(newAgent(app), email)).status).toBe(200);
  });

  it('reads the limit from the auth.deviceLimit site setting', async () => {
    const { email } = await student('setting');
    await setDeviceLimit(1);
    try {
      await signedInAgent(app, email);
      const res = await loginAgent(newAgent(app), email);
      expect(res.body.error.code).toBe('DEVICE_LIMIT_REACHED');
      expect(res.body.error.message).toMatch(/1 device\b/);
    } finally {
      await setDeviceLimit(null);
    }
  });

  it('applies to admins too (docs/SECURITY.md §3 has no role exception)', async () => {
    const { email } = await student('admin', 'ADMIN');
    for (let i = 0; i < DEFAULT_DEVICE_LIMIT; i += 1) {
      await signedInAgent(app, email);
    }
    const res = await loginAgent(newAgent(app), email);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DEVICE_LIMIT_REACHED');
  });

  it('keeps separate device records for two accounts used in the same browser', async () => {
    const first = await student('shared-a');
    const second = await student('shared-b');
    const browser = newAgent(app);
    expect((await loginAgent(browser, first.email)).status).toBe(200);
    expect((await loginAgent(browser, second.email)).status).toBe(200);

    const devices = await prisma.userDevice.findMany({
      where: { userId: { in: [first.user.id, second.user.id] } },
    });
    expect(devices).toHaveLength(2);
    expect(devices[0]?.keyHash).not.toBe(devices[1]?.keyHash);
  });
});
