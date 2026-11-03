import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminStudentDetail,
  AdminStudentListResponse,
  RevokeSessionsResponse,
  StudentEmailActionResponse,
} from '@avp/shared';
import {
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  loginAgent,
  newAgent,
  signedInAgent,
  tokenFromEmail,
  postWithCsrf,
  type Agent,
} from './helpers/auth.js';
import { call } from './helpers/courses.js';
import { expectError, learningFixtures } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// Admin student management (docs/API.md §8 "Students").

const { app, prisma, emails: mailbox } = buildTestAppWithDeps();
const fx = learningFixtures(prisma, 'adm-stu');
const emailFor = emailFactory('adm-stu');
const emails = {
  admin: emailFor('admin'),
  admin2: emailFor('admin2'),
  ann: emailFor('ann'),
  ben: emailFor('ben'),
  cat: emailFor('cat'),
};
const users = {} as Record<keyof typeof emails, string>;
let admin: Agent;
let courseId: string;
let lessonIds: string[];

beforeAll(async () => {
  users.admin = (await createTestUser(prisma, { email: emails.admin, role: 'ADMIN' })).id;
  users.admin2 = (await createTestUser(prisma, { email: emails.admin2, role: 'ADMIN' })).id;
  users.ann = (await createTestUser(prisma, { email: emails.ann, name: 'Ann Adm Stu' })).id;
  users.ben = (await createTestUser(prisma, { email: emails.ben, name: 'Ben Adm Stu' })).id;
  users.cat = (
    await createTestUser(prisma, { email: emails.cat, name: 'Cat Adm Stu', verified: false })
  ).id;
  admin = await signedInAgent(app, emails.admin);

  const course = await fx.course();
  courseId = course.courseId;
  lessonIds = [
    await fx.lesson(course, { type: 'TEXT' }),
    await fx.lesson(course, { type: 'TEXT' }),
    await fx.lesson(course, { type: 'TEXT' }),
    await fx.lesson(course, { type: 'TEXT' }),
  ];
  await fx.enroll(users.ann, courseId);
  await prisma.lessonProgress.create({
    data: { userId: users.ann, lessonId: lessonIds[0]!, completed: true, completedAt: new Date() },
  });
  const other = await fx.course();
  await fx.enroll(users.ann, other.courseId, 'REVOKED');
}, 120_000);

afterAll(async () => {
  await prisma.supportTicket.deleteMany({ where: { userId: { in: Object.values(users) } } });
  await fx.cleanup(Object.values(users));
  await deleteTestUsers(prisma, Object.values(emails));
  await disconnectTestPrisma();
}, 60_000);

async function list(query: string): Promise<AdminStudentListResponse> {
  return expectStatus(await call(admin, 'get', `/admin/students${query}`), 200)
    .body as AdminStudentListResponse;
}

async function detail(userId: string): Promise<AdminStudentDetail> {
  const res = expectStatus(await call(admin, 'get', `/admin/students/${userId}`), 200);
  return (res.body as { data: AdminStudentDetail }).data;
}

describe('GET /admin/students', () => {
  it('lists students only, with search, filters and enrollment counts', async () => {
    const body = await list('?q=Adm%20Stu&sort=name');
    expect(body.data.map((s) => s.email)).toEqual([emails.ann, emails.ben, emails.cat]);
    const ann = body.data[0]!;
    expect(ann).toMatchObject({ enrollmentCount: 2, activeEnrollmentCount: 1, status: 'ACTIVE' });
    expect(body.meta.total).toBe(3);

    // Admin accounts never appear.
    expect((await list(`?q=${encodeURIComponent(emails.admin)}`)).data).toEqual([]);
    expect((await list('?q=Adm%20Stu&verified=false')).data.map((s) => s.id)).toEqual([users.cat]);
    expect((await list('?q=Adm%20Stu&sort=-name&pageSize=1')).data.map((s) => s.id)).toEqual([
      users.cat,
    ]);
    expectError(
      await call(admin, 'get', '/admin/students?sort=passwordHash'),
      400,
      'VALIDATION_ERROR',
    );
  });
});

describe('GET /admin/students/:userId', () => {
  it('returns profile, enrollments with progress, orders, sessions and tickets', async () => {
    const annAgent = await signedInAgent(app, emails.ann);
    await call(annAgent, 'post', '/me/support-tickets', {
      subject: 'Help please',
      category: 'GENERAL',
      message: 'Hello',
    });
    const data = await detail(users.ann);
    expect(data.email).toBe(emails.ann);
    expect(JSON.stringify(data)).not.toContain('passwordHash');
    const active = data.enrollments.find((e) => e.course.id === courseId)!;
    expect(active).toMatchObject({
      status: 'ACTIVE',
      completedLessons: 1,
      totalLessons: 4,
      progressPercent: 25,
    });
    expect(data.enrollments.some((e) => e.status === 'REVOKED')).toBe(true);
    expect(data.sessions).toHaveLength(1);
    expect(data.sessions[0]).toHaveProperty('ipApprox');
    expect(data.sessions[0]).not.toHaveProperty('ipAddress');
    expect(data.devices).toHaveLength(1);
    expect(data.supportTickets).toEqual({ total: 1, open: 1 });
    expect(data.orders).toEqual({ total: 0, recent: [] });
  });

  it('answers 404 for admins (including oneself) and unknown ids', async () => {
    expectError(await call(admin, 'get', `/admin/students/${users.admin}`), 404, 'NOT_FOUND');
    expectError(await call(admin, 'get', `/admin/students/${users.admin2}`), 404, 'NOT_FOUND');
    expectError(await call(admin, 'get', '/admin/students/not-a-uuid'), 404, 'NOT_FOUND');
  });
});

describe('suspend / reactivate', () => {
  it('suspends: sessions revoked, login refused, audit-logged; reactivate lets them back', async () => {
    const benAgent = await signedInAgent(app, emails.ben);
    expectStatus(await call(benAgent, 'get', '/me/profile'), 200);

    expectError(
      await call(admin, 'post', `/admin/students/${users.ben}/suspend`, {}),
      400,
      'VALIDATION_ERROR',
    );
    const res = await call(admin, 'post', `/admin/students/${users.ben}/suspend`, {
      reason: 'Account sharing',
    });
    expect((expectStatus(res, 200).body as { data: AdminStudentDetail }).data).toMatchObject({
      status: 'SUSPENDED',
      sessions: [],
    });

    // The old session no longer works and a new login is refused.
    expect((await call(benAgent, 'get', '/me/profile')).status).toBe(401);
    expectError(await loginAgent(newAgent(app), emails.ben), 403, 'ACCOUNT_SUSPENDED');
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'user.suspend', entityId: users.ben },
    });
    expect(audit).toMatchObject({ actorUserId: users.admin });
    expect(audit?.metadata).toMatchObject({ reason: 'Account sharing', revokedSessions: 1 });

    // Recovery emails are refused while suspended.
    expectError(
      await call(admin, 'post', `/admin/students/${users.ben}/password-reset`),
      409,
      'ILLEGAL_STATE',
    );

    const back = await call(admin, 'post', `/admin/students/${users.ben}/reactivate`, {});
    expect((expectStatus(back, 200).body as { data: AdminStudentDetail }).data.status).toBe(
      'ACTIVE',
    );
    expectStatus(await loginAgent(newAgent(app), emails.ben), 200);
    expect(
      await prisma.auditLog.count({ where: { action: 'user.reactivate', entityId: users.ben } }),
    ).toBe(1);
  });

  it('refuses to act on admin accounts, including the caller', async () => {
    for (const target of [users.admin, users.admin2]) {
      for (const path of ['suspend', 'reactivate', 'password-reset', 'device-reset']) {
        const res = await call(admin, 'post', `/admin/students/${target}/${path}`, {
          reason: 'Trying it',
        });
        expectError(res, 404, 'NOT_FOUND');
      }
      expectError(
        await call(admin, 'delete', `/admin/students/${target}/sessions`),
        404,
        'NOT_FOUND',
      );
    }
    const self = await prisma.user.findUniqueOrThrow({ where: { id: users.admin } });
    expect(self.status).toBe('ACTIVE');
    // The admin is still signed in.
    expectStatus(await call(admin, 'get', '/admin/ping'), 200);
  });
});

describe('sessions', () => {
  it('revokes one session, then all', async () => {
    const first = await signedInAgent(app, emails.cat);
    const second = await signedInAgent(app, emails.cat);
    let data = await detail(users.cat);
    expect(data.sessions).toHaveLength(2);

    const target = data.sessions[0]!.id;
    const res = await call(admin, 'delete', `/admin/students/${users.cat}/sessions/${target}`);
    expect((expectStatus(res, 200).body as { data: RevokeSessionsResponse }).data).toEqual({
      revokedSessions: 1,
    });
    // Revoking it again, or another student's session id, is 404.
    expectError(
      await call(admin, 'delete', `/admin/students/${users.cat}/sessions/${target}`),
      404,
      'NOT_FOUND',
    );
    data = await detail(users.cat);
    expect(data.sessions).toHaveLength(1);
    expectError(
      await call(admin, 'delete', `/admin/students/${users.ann}/sessions/${data.sessions[0]!.id}`),
      404,
      'NOT_FOUND',
    );

    const all = await call(admin, 'delete', `/admin/students/${users.cat}/sessions`);
    expect((expectStatus(all, 200).body as { data: RevokeSessionsResponse }).data).toEqual({
      revokedSessions: 1,
    });
    expect((await call(first, 'get', '/me/profile')).status).toBe(401);
    expect((await call(second, 'get', '/me/profile')).status).toBe(401);
    expect(
      await prisma.auditLog.count({
        where: { action: { startsWith: 'session.admin_revoke' }, actorUserId: users.admin },
      }),
    ).toBeGreaterThanOrEqual(2);
  });
});

describe('recovery emails', () => {
  it('sends a working password-reset link (admin never sees it)', async () => {
    const res = await call(admin, 'post', `/admin/students/${users.ann}/password-reset`);
    const body = expectStatus(res, 200).body as { data: StudentEmailActionResponse };
    expect(body.data).toEqual({ emailSent: true });
    expect(JSON.stringify(body)).not.toMatch(/token/i);
    const email = mailbox.to(emails.ann).at(-1)!;
    expect(email.subject).toMatch(/reset/i);
    const token = tokenFromEmail(email.text);
    const reset = await postWithCsrf(newAgent(app), '/auth/reset-password', {
      token,
      password: 'another long passphrase',
    });
    expectStatus(reset, 204);
    expect(
      await prisma.auditLog.findFirst({
        where: { action: 'auth.password_reset_requested', entityId: users.ann },
        orderBy: { createdAt: 'desc' },
      }),
    ).toMatchObject({ actorUserId: users.admin });
  });

  it('sends a device-reset link', async () => {
    const res = await call(admin, 'post', `/admin/students/${users.ann}/device-reset`);
    expect(
      (expectStatus(res, 200).body as { data: StudentEmailActionResponse }).data.emailSent,
    ).toBe(true);
    const email = mailbox.to(emails.ann).at(-1)!;
    expect(email.text).toContain('/device-reset#token=');
  });

  it('resends verification only to unverified students', async () => {
    const res = await call(admin, 'post', `/admin/students/${users.cat}/resend-verification`);
    expectStatus(res, 200);
    const email = mailbox.to(emails.cat).at(-1)!;
    const token = tokenFromEmail(email.text);
    expectStatus(await postWithCsrf(newAgent(app), '/auth/verify-email', { token }), 204);
    expectError(
      await call(admin, 'post', `/admin/students/${users.cat}/resend-verification`),
      409,
      'ILLEGAL_STATE',
    );
  });
});
