import { afterAll, describe, expect, it } from 'vitest';
import { SESSION_LIFETIMES } from '../src/modules/auth/session.service.js';
import {
  API,
  cookieLine,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  fetchCsrfToken,
  signedInAgent,
} from './helpers/auth.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

const { app, prisma } = buildTestAppWithDeps();
const emailFor = emailFactory('session');
const usedEmails: string[] = [];

async function freshStudent(label: string, role: 'STUDENT' | 'ADMIN' = 'STUDENT') {
  const email = emailFor(label);
  usedEmails.push(email);
  const user = await createTestUser(prisma, { email, role });
  const agent = await signedInAgent(app, email);
  const session = await prisma.userSession.findFirstOrThrow({ where: { userId: user.id } });
  return { user, agent, session };
}

afterAll(async () => {
  await deleteTestUsers(prisma, usedEmails);
  await disconnectTestPrisma();
});

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('session lifetimes', () => {
  it('sets student idle 7 d / absolute 30 d and admin 12 h / 7 d', async () => {
    const student = await freshStudent('lifetimes-student');
    const admin = await freshStudent('lifetimes-admin', 'ADMIN');

    for (const [{ session }, lifetime] of [
      [student, SESSION_LIFETIMES.STUDENT],
      [admin, SESSION_LIFETIMES.ADMIN],
    ] as const) {
      const created = session.createdAt.getTime();
      expect(session.idleExpiresAt.getTime() - created).toBeCloseTo(lifetime.idleMs, -4);
      expect(session.expiresAt.getTime() - created).toBeCloseTo(lifetime.absoluteMs, -4);
    }
    expect(SESSION_LIFETIMES.STUDENT).toEqual({ idleMs: 7 * DAY, absoluteMs: 30 * DAY });
    expect(SESSION_LIFETIMES.ADMIN).toEqual({ idleMs: 12 * HOUR, absoluteMs: 7 * DAY });
  });

  it('treats an idle-expired session as anonymous and clears the cookie', async () => {
    const { agent, session } = await freshStudent('idle');
    await prisma.userSession.update({
      where: { id: session.id },
      data: { idleExpiresAt: new Date(Date.now() - 1000) },
    });

    const res = await agent.get(`${API}/auth/me`);
    expect(res.body.data.user).toBeNull();
    expect(cookieLine(res, 'sid')).toMatch(/^sid=;/);
  });

  it('treats an absolutely expired session as anonymous even if recently active', async () => {
    const { agent, session } = await freshStudent('absolute');
    await prisma.userSession.update({
      where: { id: session.id },
      data: { expiresAt: new Date(Date.now() - 1000), lastSeenAt: new Date() },
    });

    const res = await agent.get(`${API}/auth/me`);
    expect(res.body.data.user).toBeNull();
  });

  it('reports SESSION_EXPIRED when an expired session tries an unsafe request', async () => {
    const { agent, session } = await freshStudent('expired-guard');
    // The SPA fetched its token while the session was valid; then the session expires.
    const token = await fetchCsrfToken(agent);
    await prisma.userSession.update({
      where: { id: session.id },
      data: { idleExpiresAt: new Date(Date.now() - 1000) },
    });
    const res = await agent.post(`${API}/auth/logout`).set('X-CSRF-Token', token);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_EXPIRED');
  });

  it('slides the idle expiry on activity, at most once per minute, never past the absolute expiry', async () => {
    const { agent, session } = await freshStudent('touch');
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
    const absolute = new Date(Date.now() + HOUR);
    await prisma.userSession.update({
      where: { id: session.id },
      data: {
        lastSeenAt: twoMinutesAgo,
        idleExpiresAt: new Date(Date.now() + HOUR),
        expiresAt: absolute,
      },
    });

    await agent.get(`${API}/auth/me`).expect(200);
    const touched = await prisma.userSession.findUniqueOrThrow({ where: { id: session.id } });
    expect(touched.lastSeenAt.getTime()).toBeGreaterThan(twoMinutesAgo.getTime());
    // 7-day idle window capped at the absolute expiry one hour from now.
    expect(touched.idleExpiresAt.getTime()).toBe(absolute.getTime());

    await agent.get(`${API}/auth/me`).expect(200);
    const again = await prisma.userSession.findUniqueOrThrow({ where: { id: session.id } });
    expect(again.lastSeenAt.getTime()).toBe(touched.lastSeenAt.getTime());
  });

  it('rejects the session of a user who has been suspended and revokes it', async () => {
    const { agent, user, session } = await freshStudent('suspended');
    await prisma.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } });

    const res = await agent.get(`${API}/auth/me`);
    expect(res.body.data.user).toBeNull();
    const revoked = await prisma.userSession.findUniqueOrThrow({ where: { id: session.id } });
    expect(revoked.revokedReason).toBe('SUSPENDED');
  });

  it('rejects a revoked session', async () => {
    const { agent, session } = await freshStudent('revoked');
    await prisma.userSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date(), revokedReason: 'ADMIN_REVOKED' },
    });
    const res = await agent.get(`${API}/auth/me`);
    expect(res.body.data.user).toBeNull();
  });
});
