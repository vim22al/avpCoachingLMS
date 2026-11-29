import { randomUUID } from 'node:crypto';
import request from 'supertest';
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
import { learningFixtures } from './helpers/learning.js';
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

  it('forgot-password: 3 emails per hour per address; over that the answer is still 204', async () => {
    const { app, prisma, emails } = appWithLimits();
    const known = emailFor('forgot');
    usedEmails.push(known);
    await createTestUser(prisma, { email: known });
    const agent = newAgent(app);

    // Anyone can use up an address's quota, so its owner asking again must not see an error.
    // Known and unknown addresses get the same answers.
    for (const email of [known, emailFor('forgot-unknown')]) {
      for (let i = 0; i < 3; i += 1) {
        expect((await postWithCsrf(agent, '/auth/forgot-password', { email })).status).toBe(204);
      }
      const over = await postWithCsrf(agent, '/auth/forgot-password', { email });
      expect(over.status).toBe(204);
      expect(over.headers['retry-after']).toBeUndefined();
      expect(over.headers['ratelimit'] ?? '').not.toContain(':email');
    }
    await settleBackgroundTasks();
    expect(emails.to(known)).toHaveLength(3);
  });

  it('device-reset: the same silent quota per address', async () => {
    const { app, prisma, emails } = appWithLimits();
    const known = emailFor('device-reset');
    usedEmails.push(known);
    await createTestUser(prisma, { email: known });
    const agent = newAgent(app);

    for (let i = 0; i < 5; i += 1) {
      const res = await postWithCsrf(agent, '/auth/device-reset/request', { email: known });
      expect(res.status).toBe(204);
    }
    await settleBackgroundTasks();
    expect(emails.to(known)).toHaveLength(3);
  });

  it('forgot-password: 10 per hour per IP, then 429', async () => {
    const { app } = appWithLimits();
    const agent = newAgent(app);
    // A new address each time, so only the IP's bucket fills up.
    const ask = (label: string) =>
      postWithCsrf(agent, '/auth/forgot-password', { email: emailFor(label) });

    for (let i = 0; i < 10; i += 1) expect((await ask(`ip-${i}`)).status).toBe(204);
    const blocked = await ask('ip-10');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    await settleBackgroundTasks();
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

  it('flood guard: 1 200 requests per minute per IP, shared by the API and the public media route', async () => {
    const { app } = appWithLimits();
    const agent = newAgent(app);
    const missingImage = `${API}/media/thumbnails/${randomUUID()}/${randomUUID()}-640.webp`;
    // Sent in parallel batches to keep the test quick, each request on its own test server (one
    // agent's server warns about listener leaks past 10 at once). Same IP, so one counter.
    for (let sent = 0; sent < 1199; sent += 50) {
      const batch = Array.from({ length: Math.min(50, 1199 - sent) }, () =>
        request(app)
          .get(missingImage)
          .then((res) => res.status),
      );
      expect(new Set(await Promise.all(batch))).toEqual(new Set([404]));
    }
    // The 1 200th request is still allowed: media requests do not use the anonymous API
    // bucket (300), but the flood guard's counter is shared with the API router.
    expect((await agent.get(`${API}/auth/csrf`)).status).toBe(200);

    const blocked = await agent.get(missingImage);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.headers['cache-control']).toBe('no-store');
    expect((await agent.get(`${API}/auth/csrf`)).status).toBe(429);
  });

  it('global: 300 requests per minute per signed-in user, and per IP when anonymous', async () => {
    const { app, prisma } = appWithLimits();
    const [first, second] = [emailFor('global-a'), emailFor('global-b')];
    usedEmails.push(first, second);
    await createTestUser(prisma, { email: first });
    await createTestUser(prisma, { email: second });
    // Every client here has the same IP, like students in one classroom.
    const studentA = await signedInAgent(app, first);
    const studentB = await signedInAgent(app, second);
    const visitor = newAgent(app);

    for (let i = 0; i < 300; i += 1) {
      expect((await studentA.get(`${API}/auth/me`)).status).toBe(200);
    }
    const blocked = await studentA.get(`${API}/auth/me`);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    // Another student on the same IP has a bucket of their own.
    expect((await studentB.get(`${API}/auth/me`)).status).toBe(200);

    // Anonymous requests share the IP's bucket. Signing in used 4 of its 300 (a CSRF token and
    // a login per student).
    for (let i = 0; i < 296; i += 1) {
      expect((await visitor.get(`${API}/auth/csrf`)).status).toBe(200);
    }
    expect((await visitor.get(`${API}/auth/csrf`)).status).toBe(429);
    expect((await studentB.get(`${API}/auth/me`)).status).toBe(200);
  });

  it('playback: 60 per minute per student, so a classroom on one IP is not one bucket', async () => {
    const { app, prisma } = appWithLimits();
    const fx = learningFixtures(prisma, 'ratelimit-playback');
    const [adminEmail, first, second] = [
      emailFor('playback-admin'),
      emailFor('playback-a'),
      emailFor('playback-b'),
    ];
    usedEmails.push(adminEmail, first, second);
    const admin = await createTestUser(prisma, { email: adminEmail, role: 'ADMIN' });
    const studentRows = [
      await createTestUser(prisma, { email: first }),
      await createTestUser(prisma, { email: second }),
    ];
    const course = await fx.course();
    const lessonId = await fx.lesson(course, { videoAssetId: await fx.video(admin.id) });
    for (const row of studentRows) await fx.enroll(row.id, course.courseId);
    try {
      const studentA = await signedInAgent(app, first);
      const studentB = await signedInAgent(app, second);
      const play = (agent: typeof studentA) =>
        postWithCsrf(agent, `/learn/lessons/${lessonId}/playback`);

      for (let i = 0; i < 60; i += 1) expect((await play(studentA)).status).toBe(200);
      expect((await play(studentA)).status).toBe(429);
      // Same IP, own bucket.
      expect((await play(studentB)).status).toBe(200);
    } finally {
      await fx.cleanup(studentRows.map((row) => row.id));
    }
  });

  it('pages and the sitemap: 300 per minute per IP, apart from the API limits', async () => {
    const { app } = appWithLimits();
    for (let i = 0; i < 300; i += 1) {
      expect((await request(app).get('/sitemap.xml')).status).toBe(200);
    }
    const blocked = await request(app).get('/sitemap.xml');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    // robots.txt needs no database and the API has its own buckets.
    expect((await request(app).get('/robots.txt')).status).toBe(200);
    expect((await request(app).get(`${API}/auth/csrf`)).status).toBe(200);
  });
});
