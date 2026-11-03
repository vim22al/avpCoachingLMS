import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { settleBackgroundTasks } from '../src/utils/background-tasks.js';
import {
  API,
  TEST_PASSWORD,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  fetchCsrfToken,
  newAgent,
  postWithCsrf,
  signedInAgent,
} from './helpers/auth.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// Limits are disabled in other test files; here they are on, with a fresh in-memory store per app.
function appWithLimits() {
  return buildTestAppWithDeps({ env: { RATE_LIMIT_ENABLED: 'true' } });
}

const emailFor = emailFactory('ratelimit');
const usedEmails: string[] = [];

afterAll(async () => {
  const { prisma } = buildTestAppWithDeps();
  await deleteTestUsers(prisma, usedEmails);
  await disconnectTestPrisma();
});

describe('rate limits', () => {
  it('login: 5 attempts per 15 minutes for one IP + email, then 429 RATE_LIMITED', async () => {
    const { app } = appWithLimits();
    const agent = newAgent(app);
    const token = await fetchCsrfToken(agent);
    const attempt = (email: string) =>
      agent
        .post(`${API}/auth/login`)
        .set('X-CSRF-Token', token)
        .send({ email, password: 'wrong password here' });

    const target = emailFor('victim');
    for (let i = 0; i < 5; i += 1) {
      expect((await attempt(target)).body.error.code).toBe('INVALID_CREDENTIALS');
    }
    const blocked = await attempt(target.toUpperCase());

    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatchObject({ code: 'RATE_LIMITED' });
    expect(blocked.body.error.requestId).toBe(blocked.headers['x-request-id']);
    const retryAfter = Number(blocked.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);

    // A different email from the same IP has its own bucket.
    expect((await attempt(emailFor('other'))).status).toBe(401);
  });

  it('resend-verification: 3 per hour per account', async () => {
    const { app, prisma, emails } = appWithLimits();
    const email = emailFor('resend');
    usedEmails.push(email);
    await createTestUser(prisma, { email, verified: false, password: TEST_PASSWORD });
    const agent = await signedInAgent(app, email);

    for (let i = 0; i < 3; i += 1) {
      expect((await postWithCsrf(agent, '/auth/resend-verification')).status).toBe(204);
    }
    const blocked = await postWithCsrf(agent, '/auth/resend-verification');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(emails.to(email)).toHaveLength(3);
  });

  it('checkout: 30 quotes and 10 orders per 10 minutes per user', async () => {
    const { app, prisma } = appWithLimits();
    const email = emailFor('buyer');
    usedEmails.push(email);
    await createTestUser(prisma, { email });
    const agent = await signedInAgent(app, email);
    const token = await fetchCsrfToken(agent);
    // Invalid bodies still count: the limit applies before validation.
    const post = (path: string) =>
      agent.post(`${API}/checkout/${path}`).set('X-CSRF-Token', token).send({});

    for (let i = 0; i < 30; i += 1) expect((await post('quote')).status).toBe(400);
    expect((await post('quote')).body.error.code).toBe('RATE_LIMITED');

    for (let i = 0; i < 10; i += 1) expect((await post('orders')).status).toBe(400);
    expect((await post('orders')).body.error.code).toBe('RATE_LIMITED');
  });

  it('contact and leads: 5 per hour per IP, separate buckets', async () => {
    const { app } = appWithLimits();
    const agent = newAgent(app);
    const token = await fetchCsrfToken(agent);
    const post = (path: string) => agent.post(`${API}/${path}`).set('X-CSRF-Token', token).send({});

    for (let i = 0; i < 5; i += 1) expect((await post('contact')).status).toBe(400);
    expect((await post('contact')).status).toBe(429);
    expect((await post('leads')).status).toBe(400);
  });

  it('forgot-password: 3 per hour per email, and the limit does not depend on the account', async () => {
    const { app, prisma, emails } = appWithLimits();
    const known = emailFor('forgot');
    usedEmails.push(known);
    await createTestUser(prisma, { email: known });
    const agent = newAgent(app);

    for (const email of [known, emailFor('forgot-unknown')]) {
      for (let i = 0; i < 3; i += 1) {
        expect((await postWithCsrf(agent, '/auth/forgot-password', { email })).status).toBe(204);
      }
      const blocked = await postWithCsrf(agent, '/auth/forgot-password', { email });
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('RATE_LIMITED');
    }
    await settleBackgroundTasks();
    expect(emails.to(known)).toHaveLength(3);
  });

  it('register: 5 per hour per IP', async () => {
    const { app } = appWithLimits();
    const agent = newAgent(app);
    // Invalid bodies still count, so no accounts need to be created.
    for (let i = 0; i < 5; i += 1) {
      expect((await postWithCsrf(agent, '/auth/register', {})).status).toBe(400);
    }
    expect((await postWithCsrf(agent, '/auth/register', {})).status).toBe(429);
  });

  it('global: 300 requests per minute per IP, shared by the API and the public media route', async () => {
    const { app } = appWithLimits();
    const agent = newAgent(app);
    const missingImage = `${API}/media/thumbnails/${randomUUID()}/${randomUUID()}-640.webp`;
    for (let i = 0; i < 299; i += 1) {
      expect((await agent.get(missingImage)).status).toBe(404);
    }
    // The 300th request is still allowed; it uses the API router, so the counter is shared.
    expect((await agent.get(`${API}/auth/csrf`)).status).toBe(200);

    const blocked = await agent.get(missingImage);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.headers['cache-control']).toBe('no-store');
    expect((await agent.get(`${API}/auth/csrf`)).status).toBe(429);
  });
});
