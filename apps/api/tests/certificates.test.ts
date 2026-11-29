import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CERTIFICATE_NUMBER_PATTERN, type MyCertificate } from '@avp/shared';
import { createLogger } from '../src/config/logger.js';
import { createCertificateService } from '../src/modules/certificates/certificates.service.js';
import {
  API,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  signedInAgent,
  type Agent,
} from './helpers/auth.js';
import { call } from './helpers/courses.js';
import { resetFeatures, setFeature } from './helpers/features.js';
import { expectError, learningFixtures } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';
import { parseEnv } from '../src/config/env.js';
import { TEST_ENV_SOURCE } from './helpers/test-app.js';

const { app, prisma } = buildTestAppWithDeps();
const service = createCertificateService({
  prisma,
  logger: createLogger(parseEnv(TEST_ENV_SOURCE)),
});
const fx = learningFixtures(prisma, 'cert');
const emailFor = emailFactory('cert');
const emails = {
  admin: emailFor('admin'),
  s1: emailFor('s1'),
  s2: emailFor('s2'),
  s3: emailFor('s3'),
};
const ids = {} as Record<keyof typeof emails, string>;
let admin: Agent;
let s1: Agent;
let courseId: string;
let lessons: string[] = [];

async function completeAll(userId: string) {
  for (const lessonId of lessons) {
    await prisma.lessonProgress.upsert({
      where: { userId_lessonId: { userId, lessonId } },
      create: { userId, lessonId, completed: true, completedAt: new Date() },
      update: { completed: true, completedAt: new Date() },
    });
  }
}

beforeAll(async () => {
  await resetFeatures(prisma);
  for (const key of Object.keys(emails) as (keyof typeof emails)[]) {
    const user = await createTestUser(prisma, {
      email: emails[key],
      name: key === 's1' ? 'Asha <Student>' : 'Student',
      role: key === 'admin' ? 'ADMIN' : 'STUDENT',
    });
    ids[key] = user.id;
  }
  const course = await fx.course();
  courseId = course.courseId;
  lessons = [await fx.lesson(course, { type: 'TEXT' }), await fx.lesson(course, { type: 'TEXT' })];
  for (const key of ['s1', 's2', 's3'] as const) await fx.enroll(ids[key], courseId);
  admin = await signedInAgent(app, emails.admin);
  s1 = await signedInAgent(app, emails.s1);
});

afterAll(async () => {
  await prisma.certificate.deleteMany({ where: { courseId } });
  await fx.cleanup(Object.values(ids));
  await deleteTestUsers(prisma, Object.values(emails));
  await resetFeatures(prisma);
  await disconnectTestPrisma();
});

describe('certificates', () => {
  it('are not issued, and their routes are 404, while the flag is off', async () => {
    await completeAll(ids.s3);
    expect(await service.issueIfComplete(ids.s3, courseId)).toBe('disabled');
    expectError(await s1.get(`${API}/me/certificates`), 404, 'NOT_FOUND');
    // The whole /me area needs a session first.
    expectError(await request(app).get(`${API}/me/certificates`), 401, 'UNAUTHENTICATED');
    expectError(await call(admin, 'get', '/admin/certificates'), 404, 'NOT_FOUND');
    expect(await prisma.certificate.count({ where: { courseId } })).toBe(0);
  });

  let mine: MyCertificate;

  it('is issued when the last lesson is completed, not before', async () => {
    await setFeature(prisma, 'certificates', true);
    expectStatus(await call(s1, 'post', `/learn/lessons/${lessons[0]}/complete`), 200);
    expect(await prisma.certificate.count({ where: { userId: ids.s1 } })).toBe(0);
    expectStatus(await call(s1, 'post', `/learn/lessons/${lessons[1]}/complete`), 200);
    const list = expectStatus(await s1.get(`${API}/me/certificates`), 200).body
      .data as MyCertificate[];
    expect(list).toHaveLength(1);
    mine = list[0]!;
    expect(mine.certificateNumber).toMatch(CERTIFICATE_NUMBER_PATTERN);
    expect(mine).toMatchObject({ revoked: false, course: { id: courseId } });

    const detail = expectStatus(await s1.get(`${API}/me/certificates/${mine.id}`), 200);
    expect(detail.body.data).toMatchObject({
      studentName: 'Asha <Student>',
      certificateNumber: mine.certificateNumber,
      verificationPath: `/api/v1/certificates/${mine.certificateNumber}`,
    });
    expect(typeof detail.body.data.issuerName).toBe('string');
    // Another student's certificate is a 404.
    const s2 = await signedInAgent(app, emails.s2);
    expectError(await s2.get(`${API}/me/certificates/${mine.id}`), 404, 'NOT_FOUND');
  });

  it('is issued once under concurrent completion', async () => {
    await completeAll(ids.s2);
    const outcomes = await Promise.all(
      Array.from({ length: 6 }, () => service.issueIfComplete(ids.s2, courseId)),
    );
    expect(outcomes.filter((o) => o === 'issued')).toHaveLength(1);
    expect(await prisma.certificate.count({ where: { userId: ids.s2, courseId } })).toBe(1);
  });

  it('is issued on listing for courses completed while the feature was off', async () => {
    const s3 = await signedInAgent(app, emails.s3);
    const list = expectStatus(await s3.get(`${API}/me/certificates`), 200);
    expect(list.body.data).toHaveLength(1);
  });

  it('verifies publicly with only what a verifier needs', async () => {
    const res = expectStatus(
      await request(app).get(`${API}/certificates/${mine.certificateNumber.toLowerCase()}`),
      200,
    );
    expect(res.body.data).toEqual({
      valid: true,
      certificateNumber: mine.certificateNumber,
      studentName: 'Asha <Student>',
      courseTitle: 'cert course',
      issuedAt: mine.issuedAt,
      revoked: false,
    });
    expect(JSON.stringify(res.body)).not.toContain(emails.s1);
    expectError(
      await request(app).get(`${API}/certificates/CERT-0000-0000-0000-0000`),
      404,
      'NOT_FOUND',
    );
    expectError(await request(app).get(`${API}/certificates/not-a-number`), 404, 'NOT_FOUND');
  });

  it('admin revokes: verification shows it, and it is never re-issued', async () => {
    const list = expectStatus(
      await call(
        admin,
        'get',
        `/admin/certificates?courseId=${courseId}&q=${mine.certificateNumber}`,
      ),
      200,
    );
    expect(list.body.data).toHaveLength(1);
    expectError(
      await call(admin, 'post', `/admin/certificates/${mine.id}/revoke`, { reason: 'x' }),
      400,
      'VALIDATION_ERROR',
    );
    const revoked = expectStatus(
      await call(admin, 'post', `/admin/certificates/${mine.id}/revoke`, {
        reason: 'Completed by someone else',
      }),
      200,
    );
    expect(revoked.body.data).toMatchObject({
      revokedReason: 'Completed by someone else',
      revokedBy: { id: ids.admin },
    });
    expectError(
      await call(admin, 'post', `/admin/certificates/${mine.id}/revoke`, { reason: 'again!' }),
      409,
      'ILLEGAL_STATE',
    );
    const verify = expectStatus(
      await request(app).get(`${API}/certificates/${mine.certificateNumber}`),
      200,
    );
    expect(verify.body.data).toMatchObject({ valid: false, revoked: true });
    expect(await service.issueIfComplete(ids.s1, courseId)).toBe('exists');
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'certificate.revoke', entityId: mine.id },
    });
    expect(audit).not.toBeNull();
  });

  it('is revoked with the enrollment, and issued again once access returns', async () => {
    const [cert] = await prisma.certificate.findMany({
      where: { userId: ids.s2, courseId, revokedAt: null },
    });
    expect(cert).toBeDefined();
    const enrollment = await prisma.enrollment.findFirstOrThrow({
      where: { userId: ids.s2, courseId, status: 'ACTIVE' },
    });
    expectStatus(
      await call(admin, 'post', `/admin/enrollments/${enrollment.id}/revoke`, {
        reason: 'Refund agreed by phone',
      }),
      200,
    );
    const revoked = await prisma.certificate.findUniqueOrThrow({ where: { id: cert!.id } });
    expect(revoked).toMatchObject({
      activeKey: null,
      revokedById: null,
      revokedReason: 'Revoked with the enrollment: Refund agreed by phone',
    });
    const verify = expectStatus(
      await request(app).get(`${API}/certificates/${cert!.certificateNumber}`),
      200,
    );
    expect(verify.body.data).toMatchObject({ valid: false, revoked: true });
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'certificate.revoke', entityId: cert!.id },
    });
    expect(audit).toMatchObject({ actorUserId: ids.admin });
    // Without access it stays revoked, even though every lesson is still complete.
    expect(await service.issueIfComplete(ids.s2, courseId)).toBe('exists');

    // Enrolled again: listing the certificates issues a new one; the old one stays revoked.
    expectStatus(
      await call(admin, 'post', '/admin/enrollments', {
        userId: ids.s2,
        courseId,
        reason: 'Bought the course again',
      }),
      201,
    );
    const s2 = await signedInAgent(app, emails.s2);
    const list = expectStatus(await s2.get(`${API}/me/certificates`), 200).body
      .data as MyCertificate[];
    expect(list.map((c) => c.revoked).sort()).toEqual([false, true]);
    expect(list.find((c) => !c.revoked)?.certificateNumber).not.toBe(cert!.certificateNumber);
  });

  it('keeps verification working when the flag is turned off', async () => {
    await setFeature(prisma, 'certificates', false);
    const verify = expectStatus(
      await request(app).get(`${API}/certificates/${mine.certificateNumber}`),
      200,
    );
    expect(verify.body.data.revoked).toBe(true);
    expectError(await s1.get(`${API}/me/certificates/${mine.id}`), 404, 'NOT_FOUND');
  });
});
