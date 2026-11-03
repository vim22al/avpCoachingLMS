import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminEnrollment,
  AdminEnrollmentListResponse,
  CourseAccessResponse,
  EnrollFreeResponse,
} from '@avp/shared';
import { createEnrollmentService } from '../src/modules/enrollments/enrollments.service.js';
import { createLogger } from '../src/config/logger.js';
import { parseEnv } from '../src/config/env.js';
import {
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  fetchCsrfToken,
  API,
  newAgent,
  signedInAgent,
  type Agent,
} from './helpers/auth.js';
import { call } from './helpers/courses.js';
import { expectError, learningFixtures } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma, TEST_ENV_SOURCE } from './helpers/test-app.js';

// Enrollment & access (docs/PRD.md §4.9, TESTING.md §2 "Enrollment").

const { app, prisma } = buildTestAppWithDeps();
const fx = learningFixtures(prisma, 'enroll');
const emailFor = emailFactory('enroll');
const DAY = 86_400_000;
const emails = {
  admin: emailFor('admin'),
  student: emailFor('student'),
  racer: emailFor('racer'),
  unverified: emailFor('unverified'),
  lapsed: emailFor('lapsed'),
  revoked: emailFor('revoked'),
  manual: emailFor('manual'),
};
type Who = keyof typeof emails;
const users = {} as Record<Who, string>;
const agents = {} as Record<Who, Agent>;

async function enrollFree(agent: Agent, courseId: string) {
  return call(agent, 'post', `/learn/courses/${courseId}/enroll-free`);
}

async function playLesson(agent: Agent, lessonId: string) {
  return call(agent, 'post', `/learn/lessons/${lessonId}/playback`);
}

async function access(agent: Agent, courseId: string): Promise<CourseAccessResponse> {
  const res = await agent.get(`${API}/me/courses/${courseId}/access`);
  return (expectStatus(res, 200).body as { data: CourseAccessResponse }).data;
}

/** A free published course with one lesson playable by enrolled students. */
async function freeCourse(input: Parameters<typeof fx.course>[0] = {}) {
  const course = await fx.course({ pricePaise: 0, ...input });
  const lessonId = await fx.lesson(course, { videoAssetId: await fx.video(users.admin) });
  return { ...course, lessonId };
}

beforeAll(async () => {
  for (const [key, email] of Object.entries(emails) as [Who, string][]) {
    const user = await createTestUser(prisma, {
      email,
      role: key === 'admin' ? 'ADMIN' : 'STUDENT',
      verified: key !== 'unverified',
    });
    users[key] = user.id;
  }
  for (const key of Object.keys(emails) as Who[]) {
    agents[key] = await signedInAgent(app, emails[key]);
  }
});

afterAll(async () => {
  await fx.cleanup(Object.values(users));
  await deleteTestUsers(prisma, Object.values(emails));
  await disconnectTestPrisma();
});

describe('POST /learn/courses/:courseId/enroll-free', () => {
  it('enrolls a verified student in a free course and opens its lessons', async () => {
    const course = await freeCourse();
    expectError(await playLesson(agents.student, course.lessonId), 403, 'ENROLLMENT_REQUIRED');
    const res = await enrollFree(agents.student, course.courseId);
    const { enrollment } = (expectStatus(res, 201).body as { data: EnrollFreeResponse }).data;
    expect(enrollment).toMatchObject({
      courseId: course.courseId,
      source: 'FREE',
      status: 'ACTIVE',
      expiresAt: null,
    });
    expectStatus(await playLesson(agents.student, course.lessonId), 200);
    expect(await access(agents.student, course.courseId)).toEqual({
      enrolled: true,
      status: 'ACTIVE',
      expiresAt: null,
      canRepurchase: false,
    });
  });

  it('treats a sale price of 0 as free', async () => {
    const course = await freeCourse({ pricePaise: 50_000, salePricePaise: 0 });
    expectStatus(await enrollFree(agents.student, course.courseId), 201);
  });

  it('refuses paid courses', async () => {
    const paid = await freeCourse({ pricePaise: 49_900 });
    expectError(await enrollFree(agents.student, paid.courseId), 409, 'ILLEGAL_STATE');
    const onSale = await freeCourse({ pricePaise: 49_900, salePricePaise: 100 });
    expectError(await enrollFree(agents.student, onSale.courseId), 409, 'ILLEGAL_STATE');
    expect(
      await prisma.enrollment.count({ where: { userId: users.student, courseId: paid.courseId } }),
    ).toBe(0);
  });

  it('refuses draft, archived and unknown courses with 404', async () => {
    const draft = await freeCourse({ status: 'DRAFT' });
    const archived = await freeCourse({ status: 'ARCHIVED' });
    for (const id of [draft.courseId, archived.courseId, '0190a0b0-0000-7000-8000-000000000000']) {
      expectError(await enrollFree(agents.student, id), 404, 'NOT_FOUND');
    }
  });

  it('requires a verified email and a session', async () => {
    const course = await freeCourse();
    expectError(await enrollFree(agents.unverified, course.courseId), 403, 'EMAIL_NOT_VERIFIED');
    const anon = newAgent(app);
    const token = await fetchCsrfToken(anon);
    const res = await anon
      .post(`${API}/learn/courses/${course.courseId}/enroll-free`)
      .set('X-CSRF-Token', token);
    expectError(res, 401, 'UNAUTHENTICATED');
  });

  it('answers 409 ALREADY_ENROLLED to a second enrollment', async () => {
    const course = await freeCourse();
    expectStatus(await enrollFree(agents.student, course.courseId), 201);
    expectError(await enrollFree(agents.student, course.courseId), 409, 'ALREADY_ENROLLED');
    expect(
      await prisma.enrollment.count({
        where: { userId: users.student, courseId: course.courseId },
      }),
    ).toBe(1);
  });

  it('creates exactly one enrollment under concurrent requests', async () => {
    const course = await freeCourse();
    // Tokens first: a supertest agent must not wait on another request while sending.
    const tokens = await Promise.all(Array.from({ length: 5 }, () => fetchCsrfToken(agents.racer)));
    const results = await Promise.all(
      tokens.map((token) =>
        agents.racer
          .post(`${API}/learn/courses/${course.courseId}/enroll-free`)
          .set('X-CSRF-Token', token),
      ),
    );
    const statuses = results.map((res) => res.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409]);
    for (const res of results.filter((r) => r.status === 409)) {
      expect(res.body.error.code).toBe('ALREADY_ENROLLED');
    }
    expect(
      await prisma.enrollment.count({ where: { userId: users.racer, courseId: course.courseId } }),
    ).toBe(1);
  });
});

describe('expiry from the course access policy', () => {
  it('LIFETIME → no end date', async () => {
    const course = await freeCourse({ accessPolicy: 'LIFETIME' });
    const res = await enrollFree(agents.student, course.courseId);
    expect((res.body as { data: EnrollFreeResponse }).data.enrollment.expiresAt).toBeNull();
  });

  it('DAYS_AFTER_ENROLLMENT → N days after enrolling', async () => {
    const course = await freeCourse({ accessPolicy: 'DAYS_AFTER_ENROLLMENT', accessDays: 30 });
    const before = Date.now();
    const res = expectStatus(await enrollFree(agents.student, course.courseId), 201);
    const { enrollment } = (res.body as { data: EnrollFreeResponse }).data;
    const expires = new Date(enrollment.expiresAt ?? '').getTime();
    expect(expires - new Date(enrollment.enrolledAt).getTime()).toBe(30 * DAY);
    expect(expires).toBeGreaterThanOrEqual(before + 30 * DAY - 1000);
  });

  it('FIXED_DATE → the course end date; refused once it has passed', async () => {
    const end = new Date(Date.now() + 10 * DAY);
    end.setUTCMilliseconds(0);
    const course = await freeCourse({ accessPolicy: 'FIXED_DATE', accessEndsAt: end });
    const res = expectStatus(await enrollFree(agents.student, course.courseId), 201);
    expect((res.body as { data: EnrollFreeResponse }).data.enrollment.expiresAt).toBe(
      end.toISOString(),
    );

    const ended = await freeCourse({
      accessPolicy: 'FIXED_DATE',
      accessEndsAt: new Date(Date.now() - DAY),
    });
    expectError(await enrollFree(agents.student, ended.courseId), 409, 'ILLEGAL_STATE');
  });
});

describe('expired, revoked and repurchase', () => {
  it('an ACTIVE enrollment past its end date loses access before the job runs', async () => {
    const course = await freeCourse();
    await fx.enroll(users.lapsed, course.courseId, 'ACTIVE', new Date(Date.now() - 1000));
    expectError(await playLesson(agents.lapsed, course.lessonId), 403, 'ENROLLMENT_EXPIRED');
    expect(await access(agents.lapsed, course.courseId)).toMatchObject({
      enrolled: false,
      status: 'EXPIRED',
      canRepurchase: true,
    });
    // Repurchase (here: free re-enrollment) replaces the lapsed one.
    expectStatus(await enrollFree(agents.lapsed, course.courseId), 201);
    expectStatus(await playLesson(agents.lapsed, course.lessonId), 200);
    const rows = await prisma.enrollment.findMany({
      where: { userId: users.lapsed, courseId: course.courseId },
      orderBy: { enrolledAt: 'asc' },
    });
    expect(rows.map((row) => row.status)).toEqual(['EXPIRED', 'ACTIVE']);
  });

  it('respects allowRepurchase = false', async () => {
    const course = await freeCourse({ allowRepurchase: false });
    await fx.enroll(users.lapsed, course.courseId, 'EXPIRED', new Date(Date.now() - DAY));
    expect((await access(agents.lapsed, course.courseId)).canRepurchase).toBe(false);
    expectError(await enrollFree(agents.lapsed, course.courseId), 409, 'REPURCHASE_NOT_ALLOWED');
  });

  it('a revoked student cannot re-enroll themselves', async () => {
    const course = await freeCourse();
    await fx.enroll(users.revoked, course.courseId, 'REVOKED');
    expect(await access(agents.revoked, course.courseId)).toMatchObject({
      enrolled: false,
      status: 'REVOKED',
      canRepurchase: false,
    });
    expectError(await enrollFree(agents.revoked, course.courseId), 403, 'ENROLLMENT_REVOKED');
  });

  it('access status for a never-enrolled student, and 404 for draft courses', async () => {
    const course = await freeCourse();
    expect(await access(agents.manual, course.courseId)).toEqual({
      enrolled: false,
      status: null,
      expiresAt: null,
      canRepurchase: true,
    });
    const draft = await freeCourse({ status: 'DRAFT' });
    expectError(
      await agents.manual.get(`${API}/me/courses/${draft.courseId}/access`),
      404,
      'NOT_FOUND',
    );
  });
});

describe('admin enrollments', () => {
  it('manual enrollment needs a reason, is audit-logged and grants access', async () => {
    const course = await freeCourse({ pricePaise: 99_900 });
    expectError(
      await call(agents.admin, 'post', '/admin/enrollments', {
        userId: users.manual,
        courseId: course.courseId,
      }),
      400,
      'VALIDATION_ERROR',
    );
    const res = await call(agents.admin, 'post', '/admin/enrollments', {
      userId: users.manual,
      courseId: course.courseId,
      reason: 'Scholarship',
    });
    const enrollment = (expectStatus(res, 201).body as { data: AdminEnrollment }).data;
    expect(enrollment).toMatchObject({
      source: 'MANUAL',
      status: 'ACTIVE',
      manualReason: 'Scholarship',
      grantedBy: { id: users.admin },
      user: { id: users.manual, email: emails.manual },
    });
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'enrollment.manual_create', entityId: enrollment.id },
    });
    expect(audit).toMatchObject({ actorUserId: users.admin });
    expect(audit?.metadata).toMatchObject({ reason: 'Scholarship', courseId: course.courseId });
    expectStatus(await playLesson(agents.manual, course.lessonId), 200);

    expectError(
      await call(agents.admin, 'post', '/admin/enrollments', {
        userId: users.manual,
        courseId: course.courseId,
        reason: 'Again',
      }),
      409,
      'ALREADY_ENROLLED',
    );
  });

  it('manual enrollment takes an explicit end date or the course policy', async () => {
    const course = await freeCourse({ accessPolicy: 'DAYS_AFTER_ENROLLMENT', accessDays: 7 });
    const res = await call(agents.admin, 'post', '/admin/enrollments', {
      userId: users.admin,
      courseId: course.courseId,
      reason: 'Own testing',
    });
    const policy = (expectStatus(res, 201).body as { data: AdminEnrollment }).data;
    expect(new Date(policy.expiresAt ?? '').getTime() - new Date(policy.enrolledAt).getTime()).toBe(
      7 * DAY,
    );
    const other = await freeCourse({ accessPolicy: 'DAYS_AFTER_ENROLLMENT', accessDays: 7 });
    expectStatus(
      await call(agents.admin, 'post', '/admin/enrollments', {
        userId: users.admin,
        courseId: other.courseId,
        reason: 'Lifetime grant',
        expiresAt: null,
      }),
      201,
    );
    expectError(
      await call(agents.admin, 'post', '/admin/enrollments', {
        userId: users.admin,
        courseId: other.courseId,
        reason: 'Past date',
        expiresAt: new Date(Date.now() - DAY).toISOString(),
      }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('manual enrollment is refused for draft courses and unknown students', async () => {
    const draft = await freeCourse({ status: 'DRAFT' });
    expectError(
      await call(agents.admin, 'post', '/admin/enrollments', {
        userId: users.manual,
        courseId: draft.courseId,
        reason: 'Testing',
      }),
      404,
      'NOT_FOUND',
    );
    const course = await freeCourse();
    expectError(
      await call(agents.admin, 'post', '/admin/enrollments', {
        userId: '0190a0b0-0000-7000-8000-000000000000',
        courseId: course.courseId,
        reason: 'Testing',
      }),
      404,
      'NOT_FOUND',
    );
  });

  it('revoke removes access immediately, keeps progress, and is audit-logged', async () => {
    const course = await freeCourse();
    const enrollment = await fx.enroll(users.manual, course.courseId);
    await prisma.lessonProgress.create({
      data: { userId: users.manual, lessonId: course.lessonId, positionSeconds: 30 },
    });
    expectStatus(await playLesson(agents.manual, course.lessonId), 200);
    const res = await call(agents.admin, 'post', `/admin/enrollments/${enrollment.id}/revoke`, {
      reason: 'Chargeback',
    });
    expect((expectStatus(res, 200).body as { data: AdminEnrollment }).data).toMatchObject({
      status: 'REVOKED',
      revokedReason: 'Chargeback',
    });
    expectError(await playLesson(agents.manual, course.lessonId), 403, 'ENROLLMENT_REVOKED');
    expect(
      await prisma.lessonProgress.count({
        where: { userId: users.manual, lessonId: course.lessonId },
      }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { action: 'enrollment.revoke', entityId: enrollment.id },
      }),
    ).toBe(1);
    expectError(
      await call(agents.admin, 'post', `/admin/enrollments/${enrollment.id}/revoke`, {
        reason: 'Twice',
      }),
      409,
      'ILLEGAL_STATE',
    );
    // An admin can enroll the student again (manual ignores the revoke).
    expectStatus(
      await call(agents.admin, 'post', '/admin/enrollments', {
        userId: users.manual,
        courseId: course.courseId,
        reason: 'Resolved',
      }),
      201,
    );
  });

  it('extend changes the end date and reactivates an expired enrollment', async () => {
    const course = await freeCourse();
    const enrollment = await fx.enroll(
      users.manual,
      course.courseId,
      'EXPIRED',
      new Date(Date.now() - DAY),
    );
    expectError(await playLesson(agents.manual, course.lessonId), 403, 'ENROLLMENT_EXPIRED');
    const until = new Date(Date.now() + 30 * DAY).toISOString();
    const res = await call(agents.admin, 'post', `/admin/enrollments/${enrollment.id}/extend`, {
      expiresAt: until,
      reason: 'Goodwill',
    });
    expect((expectStatus(res, 200).body as { data: AdminEnrollment }).data).toMatchObject({
      status: 'ACTIVE',
      expiresAt: until,
    });
    expectStatus(await playLesson(agents.manual, course.lessonId), 200);
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'enrollment.extend', entityId: enrollment.id },
    });
    expect(audit?.metadata).toMatchObject({ previousStatus: 'EXPIRED', expiresAt: until });

    // Lifetime, then refuse past dates.
    const lifetime = await call(
      agents.admin,
      'post',
      `/admin/enrollments/${enrollment.id}/extend`,
      { expiresAt: null },
    );
    expect(
      (expectStatus(lifetime, 200).body as { data: AdminEnrollment }).data.expiresAt,
    ).toBeNull();
    expectError(
      await call(agents.admin, 'post', `/admin/enrollments/${enrollment.id}/extend`, {
        expiresAt: new Date(Date.now() - DAY).toISOString(),
      }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('extend refuses revoked enrollments and unknown ids', async () => {
    const course = await freeCourse();
    const revoked = await fx.enroll(users.manual, course.courseId, 'REVOKED');
    expectError(
      await call(agents.admin, 'post', `/admin/enrollments/${revoked.id}/extend`, {
        expiresAt: null,
      }),
      409,
      'ILLEGAL_STATE',
    );
    expectError(
      await call(
        agents.admin,
        'post',
        '/admin/enrollments/0190a0b0-0000-7000-8000-000000000000/extend',
        {
          expiresAt: null,
        },
      ),
      404,
      'NOT_FOUND',
    );
  });

  it('lists enrollments filtered by course and effective status', async () => {
    const course = await freeCourse();
    await fx.enroll(users.student, course.courseId);
    await fx.enroll(users.lapsed, course.courseId, 'ACTIVE', new Date(Date.now() - 1000));
    await fx.enroll(users.revoked, course.courseId, 'REVOKED');
    const list = async (query: string) => {
      const res = await agents.admin.get(
        `${API}/admin/enrollments?courseId=${course.courseId}${query}`,
      );
      return (expectStatus(res, 200).body as AdminEnrollmentListResponse).data.map(
        (e) => e.user.id,
      );
    };
    expect((await list('')).sort()).toEqual([users.student, users.lapsed, users.revoked].sort());
    expect(await list('&status=ACTIVE')).toEqual([users.student]);
    expect(await list('&status=EXPIRED')).toEqual([users.lapsed]);
    expect(await list('&status=REVOKED')).toEqual([users.revoked]);
    expect(await list(`&q=${encodeURIComponent(emails.revoked)}`)).toEqual([users.revoked]);
    expectError(
      await agents.admin.get(`${API}/admin/enrollments?bogus=1`),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('is admin-only', async () => {
    expectError(await agents.student.get(`${API}/admin/enrollments`), 403, 'FORBIDDEN');
  });
});

describe('expire-enrollments job', () => {
  it('flips lapsed ACTIVE enrollments to EXPIRED and is idempotent', async () => {
    const env = parseEnv({ ...TEST_ENV_SOURCE, LOG_LEVEL: 'silent' });
    const service = createEnrollmentService({ prisma, logger: createLogger(env) });
    const course = await freeCourse();
    const lapsed = await fx.enroll(
      users.racer,
      course.courseId,
      'ACTIVE',
      new Date(Date.now() - 1000),
    );
    const current = await freeCourse();
    const live = await fx.enroll(
      users.racer,
      current.courseId,
      'ACTIVE',
      new Date(Date.now() + DAY),
    );

    const first = await service.expireLapsed();
    expect(first.expired).toBeGreaterThanOrEqual(1);
    expect(await prisma.enrollment.findUnique({ where: { id: lapsed.id } })).toMatchObject({
      status: 'EXPIRED',
      activeKey: null,
    });
    expect(await prisma.enrollment.findUnique({ where: { id: live.id } })).toMatchObject({
      status: 'ACTIVE',
    });
    expect((await service.expireLapsed()).expired).toBe(0);
  });
});
