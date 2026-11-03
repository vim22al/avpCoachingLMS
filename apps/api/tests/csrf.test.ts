import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import {
  API,
  TEST_PASSWORD,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  fetchCsrfToken,
  newAgent,
  signedInAgent,
} from './helpers/auth.js';
import { TEST_ORIGIN, buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

const { app, prisma } = buildTestAppWithDeps({
  env: { CORS_ALLOWED_ORIGINS: 'https://partner.example' },
});
const emailFor = emailFactory('csrf');
const studentEmail = emailFor('student');
const otherEmail = emailFor('other');

afterAll(async () => {
  await deleteTestUsers(prisma, [studentEmail, otherEmail]);
  await disconnectTestPrisma();
});

const loginBody = { email: 'nobody@example.test', password: TEST_PASSWORD };

describe('CSRF protection on unsafe requests', () => {
  it('rejects a request without a token', async () => {
    const agent = newAgent(app);
    await fetchCsrfToken(agent);
    const res = await agent.post(`${API}/auth/login`).send(loginBody);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('rejects an invalid token', async () => {
    const agent = newAgent(app);
    const token = await fetchCsrfToken(agent);
    const res = await agent
      .post(`${API}/auth/login`)
      .set('X-CSRF-Token', `${token.slice(0, -2)}xx`)
      .send(loginBody);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it("rejects another visitor's anonymous token (it is bound to their cookie)", async () => {
    const victim = newAgent(app);
    const attacker = newAgent(app);
    const attackerToken = await fetchCsrfToken(attacker);
    await fetchCsrfToken(victim);

    const res = await victim
      .post(`${API}/auth/login`)
      .set('X-CSRF-Token', attackerToken)
      .send(loginBody);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('rejects a token sent without the anonymous cookie', async () => {
    const token = await fetchCsrfToken(newAgent(app));
    const res = await request(app)
      .post(`${API}/auth/login`)
      .set('Origin', TEST_ORIGIN)
      .set('X-CSRF-Token', token)
      .send(loginBody);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('rejects a foreign Origin even with a valid token', async () => {
    const agent = newAgent(app);
    const token = await fetchCsrfToken(agent);
    const res = await agent
      .post(`${API}/auth/login`)
      .set('Origin', 'https://evil.example')
      .set('X-CSRF-Token', token)
      .send(loginBody);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('rejects a request with neither Origin nor Referer', async () => {
    const agent = request.agent(app);
    const token = await fetchCsrfToken(agent);
    const res = await agent.post(`${API}/auth/login`).set('X-CSRF-Token', token).send(loginBody);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('accepts an allowed Referer when Origin is absent, and configured CORS origins', async () => {
    const viaReferer = request.agent(app);
    const token = await fetchCsrfToken(viaReferer);
    const res = await viaReferer
      .post(`${API}/auth/login`)
      .set('Referer', `${TEST_ORIGIN}/login?next=/dashboard`)
      .set('X-CSRF-Token', token)
      .send(loginBody);
    // Past CSRF: the generic login failure for an unknown account.
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');

    const partner = request.agent(app).set('Origin', 'https://partner.example');
    const partnerToken = await fetchCsrfToken(partner);
    const partnerRes = await partner
      .post(`${API}/auth/login`)
      .set('X-CSRF-Token', partnerToken)
      .send(loginBody);
    expect(partnerRes.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('requires the session token once signed in (the anonymous token stops working)', async () => {
    await createTestUser(prisma, { email: studentEmail });
    const agent = newAgent(app);
    const anonymousToken = await fetchCsrfToken(agent);
    await agent
      .post(`${API}/auth/login`)
      .set('X-CSRF-Token', anonymousToken)
      .send({ email: studentEmail, password: TEST_PASSWORD })
      .expect(200);

    const stale = await agent.post(`${API}/auth/logout`).set('X-CSRF-Token', anonymousToken);
    expect(stale.body.error.code).toBe('CSRF_INVALID');

    const sessionToken = await fetchCsrfToken(agent);
    await agent.post(`${API}/auth/logout`).set('X-CSRF-Token', sessionToken).expect(204);
  });

  it("rejects another session's token", async () => {
    await createTestUser(prisma, { email: otherEmail });
    const mine = await signedInAgent(app, otherEmail);
    const someoneElse = await signedInAgent(app, studentEmail);
    const theirToken = await fetchCsrfToken(someoneElse);

    const res = await mine.post(`${API}/auth/logout`).set('X-CSRF-Token', theirToken);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('does not apply to safe methods', async () => {
    const res = await request(app).get(`${API}/auth/me`).set('Origin', 'https://evil.example');
    expect(res.status).toBe(200);
  });
});
