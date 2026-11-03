import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEVICE_LIMIT_SETTING_KEY } from '../src/modules/auth/device.service.js';
import { settleBackgroundTasks } from '../src/utils/background-tasks.js';
import {
  API,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  fetchCsrfToken,
  loginAgent,
  newAgent,
  postWithCsrf,
  TEST_PASSWORD,
  tokenFromEmail,
  type Agent,
} from './helpers/auth.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// Races a real browser (double-submit, two tabs) or a script can trigger. Each agent fetches
// its CSRF token first, so only the action itself runs concurrently.

const { app, emails, prisma } = buildTestAppWithDeps();
const emailFor = emailFactory('race');
const usedEmails: string[] = [];
let originalSetting: unknown;

async function student(label: string) {
  const email = emailFor(label);
  usedEmails.push(email);
  const user = await createTestUser(prisma, { email });
  return { email, user };
}

/** An agent with its CSRF token ready, so a later POST is a single request. */
async function readyAgent(agent: Agent = newAgent(app)) {
  const csrf = await fetchCsrfToken(agent);
  return {
    post: (path: string, body: object) =>
      agent.post(`${API}${path}`).set('X-CSRF-Token', csrf).send(body),
  };
}

function readyAgents(count: number) {
  return Promise.all(Array.from({ length: count }, () => readyAgent()));
}

function statuses(responses: { status: number }[]): number[] {
  return responses.map((res) => res.status).sort();
}

beforeAll(async () => {
  originalSetting = (
    await prisma.siteSetting.findUnique({ where: { key: DEVICE_LIMIT_SETTING_KEY } })
  )?.value;
  // No row: the built-in default limit of 2 applies.
  await prisma.siteSetting.deleteMany({ where: { key: DEVICE_LIMIT_SETTING_KEY } });
});

beforeEach(() => emails.clear());

afterAll(async () => {
  if (typeof originalSetting === 'number') {
    await prisma.siteSetting.create({
      data: { key: DEVICE_LIMIT_SETTING_KEY, value: originalSetting },
    });
  }
  await deleteTestUsers(prisma, usedEmails);
  await disconnectTestPrisma();
});

describe('concurrent auth requests', () => {
  it('registers several new accounts at once without errors', async () => {
    const addresses = Array.from({ length: 8 }, (_, i) => emailFor(`register-${i}`));
    usedEmails.push(...addresses);
    const agents = await readyAgents(addresses.length);

    const responses = await Promise.all(
      addresses.map((email, i) =>
        agents[i]!.post('/auth/register', { name: 'Racer', email, password: TEST_PASSWORD }),
      ),
    );

    expect(statuses(responses)).toEqual(addresses.map(() => 201));
    for (const email of addresses) expect(emails.to(email)).toHaveLength(1);
  });

  it('lets at most `limit` new devices in when they log in at the same moment', async () => {
    const { email, user } = await student('device-race');
    const agents = await readyAgents(6);

    const responses = await Promise.all(
      agents.map(({ post }) => post('/auth/login', { email, password: TEST_PASSWORD })),
    );

    // Default limit 2: exactly two win and the rest are refused (never a 500).
    expect(statuses(responses)).toEqual([200, 200, 403, 403, 403, 403]);
    for (const res of responses.filter((r) => r.status === 403)) {
      expect(res.body.error.code).toBe('DEVICE_LIMIT_REACHED');
    }
    const signedInDevices = await prisma.userDevice.count({
      where: { userId: user.id, revokedAt: null, sessions: { some: { revokedAt: null } } },
    });
    expect(signedInDevices).toBe(2);
  });

  it('handles a double-submitted login from one browser', async () => {
    const first = await student('double-a');
    const second = await student('double-b');
    // The browser already has a `did` cookie, from another account.
    const browser = newAgent(app);
    expectStatus(await loginAgent(browser, first.email), 200);
    const { post } = await readyAgent(browser);

    const responses = await Promise.all([
      post('/auth/login', { email: second.email, password: TEST_PASSWORD }),
      post('/auth/login', { email: second.email, password: TEST_PASSWORD }),
    ]);

    expect(statuses(responses)).toEqual([200, 200]);
    expect(await prisma.userDevice.count({ where: { userId: second.user.id } })).toBe(1);
  });

  it('accepts a password-reset token exactly once when it is used concurrently', async () => {
    const { email } = await student('reset-race');
    expectStatus(await postWithCsrf(newAgent(app), '/auth/forgot-password', { email }), 204);
    await settleBackgroundTasks();
    const token = tokenFromEmail(emails.to(email)[0]!.text);
    const agents = await readyAgents(3);

    const responses = await Promise.all(
      agents.map(({ post }, i) =>
        post('/auth/reset-password', { token, password: `a racing new passphrase ${i}` }),
      ),
    );

    expect(statuses(responses)).toEqual([204, 400, 400]);
    for (const res of responses.filter((r) => r.status === 400)) {
      expect(res.body.error.code).toBe('INVALID_TOKEN');
    }
  });

  it('accepts a verification token exactly once when it is used concurrently', async () => {
    const address = emailFor('verify-race');
    usedEmails.push(address);
    expectStatus(
      await postWithCsrf(newAgent(app), '/auth/register', {
        name: 'Racer',
        email: address,
        password: TEST_PASSWORD,
      }),
      201,
    );
    const token = tokenFromEmail(emails.to(address)[0]!.text);
    const agents = await readyAgents(3);

    const responses = await Promise.all(
      agents.map(({ post }) => post('/auth/verify-email', { token })),
    );

    expect(statuses(responses)).toEqual([204, 400, 400]);
  });

  it('accepts a device-reset token exactly once when it is used concurrently', async () => {
    const { email } = await student('device-reset-race');
    expectStatus(await postWithCsrf(newAgent(app), '/auth/device-reset/request', { email }), 204);
    await settleBackgroundTasks();
    const token = tokenFromEmail(emails.to(email)[0]!.text);
    const agents = await readyAgents(3);

    const responses = await Promise.all(
      agents.map(({ post }) => post('/auth/device-reset/confirm', { token })),
    );

    expect(statuses(responses)).toEqual([204, 400, 400]);
  });

  it('sends every concurrently requested reset email and keeps only the newest link', async () => {
    const users = [await student('forgot-a'), await student('forgot-b')];
    const agents = await readyAgents(6);

    const responses = await Promise.all(
      agents.map(({ post }, i) => post('/auth/forgot-password', { email: users[i % 2]!.email })),
    );
    expect(statuses(responses)).toEqual(agents.map(() => 204));
    await settleBackgroundTasks();

    for (const { email, user } of users) {
      expect(emails.to(email)).toHaveLength(3);
      const unused = await prisma.passwordResetToken.count({
        where: { userId: user.id, usedAt: null },
      });
      expect(unused).toBe(1);
    }
  });
});
