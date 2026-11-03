import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminAnnouncement } from '@avp/shared';
import { parseEnv } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import {
  createEmailService,
  MAX_ATTEMPTS,
  queueEmails,
} from '../src/modules/email/email.service.js';
import { runOutbox } from '../src/modules/email/outbox-job.js';
import {
  ANNOUNCEMENT_BATCH_SIZE,
  createNotificationService,
} from '../src/modules/notifications/notifications.service.js';
import { MemoryEmailProvider } from '../src/providers/email/memory-email-provider.js';
import {
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  signedInAgent,
  TEST_PASSWORD,
  type Agent,
} from './helpers/auth.js';
import { call } from './helpers/courses.js';
import { expectError, learningFixtures } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma, TEST_ENV_SOURCE } from './helpers/test-app.js';

const env = parseEnv(TEST_ENV_SOURCE);
const logger = createLogger(env);
const { app, prisma } = buildTestAppWithDeps();
const provider = new MemoryEmailProvider();
const emailService = createEmailService({ prisma, provider, logger, env });
const notifications = createNotificationService({ prisma, logger });
const fx = learningFixtures(prisma, 'notify');
const emailFor = emailFactory('notify');
const emails = {
  admin: emailFor('admin'),
  a: emailFor('a'),
  optOut: emailFor('optout'),
  unverified: emailFor('unverified'),
  suspended: emailFor('suspended'),
  lapsed: emailFor('lapsed'),
};
const ids = {} as Record<keyof typeof emails, string>;
const bulkPrefix = `notify-bulk-${randomUUID().slice(0, 8)}`;
let admin: Agent;
let courseId: string;
let bulkCourseId: string;
const DAY = 86_400_000;

/** Runs the outbox until nothing more is due at `now`. */
const drain = (now: Date) => runOutbox(emailService, { now: () => now, maxBatches: 50 });

beforeAll(async () => {
  for (const key of Object.keys(emails) as (keyof typeof emails)[]) {
    const user = await createTestUser(prisma, {
      email: emails[key],
      name: key === 'a' ? 'Asha' : 'Student',
      role: key === 'admin' ? 'ADMIN' : 'STUDENT',
      verified: key !== 'unverified',
      status: key === 'suspended' ? 'SUSPENDED' : 'ACTIVE',
    });
    ids[key] = user.id;
  }
  const course = await fx.course();
  courseId = course.courseId;
  await fx.lesson(course, { type: 'TEXT' });
  for (const key of ['optOut', 'unverified', 'suspended'] as const)
    await fx.enroll(ids[key], courseId);
  await fx.enroll(ids.lapsed, courseId, 'ACTIVE', new Date(Date.now() - DAY));
  bulkCourseId = (await fx.course()).courseId;
  admin = await signedInAgent(app, emails.admin);
});

afterAll(async () => {
  const bulk = await prisma.user.findMany({
    where: { email: { startsWith: bulkPrefix } },
    select: { id: true },
  });
  await prisma.enrollment.deleteMany({ where: { userId: { in: bulk.map((u) => u.id) } } });
  await prisma.user.deleteMany({ where: { id: { in: bulk.map((u) => u.id) } } });
  await prisma.announcement.deleteMany({ where: { courseId: { in: [courseId, bulkCourseId] } } });
  await prisma.announcement.deleteMany({ where: { createdById: ids.admin } });
  await fx.cleanup(Object.values(ids));
  await deleteTestUsers(prisma, Object.values(emails));
  await disconnectTestPrisma();
});

describe('enrollment confirmation', () => {
  it('queues an email for a manual enrollment and the outbox sends it', async () => {
    const res = await call(admin, 'post', '/admin/enrollments', {
      userId: ids.a,
      courseId,
      reason: 'Scholarship',
    });
    expectStatus(res, 201);
    const row = await prisma.notification.findFirstOrThrow({
      where: { userId: ids.a, template: 'enrollment.confirmed' },
    });
    expect(row).toMatchObject({
      status: 'QUEUED',
      dedupeKey: `enrollment-confirmed:${res.body.data.id}`,
    });
    await drain(new Date());
    const sent = provider.to(emails.a);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.subject).toBe('You are enrolled in notify course');
    expect(sent[0]?.text).toContain(`/learn/${courseId}`);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'SENT',
    );
  });
});

describe('announcements', () => {
  it('lets a student opt out from the profile', async () => {
    const agent = await signedInAgent(app, emails.optOut, TEST_PASSWORD);
    const res = expectStatus(
      await call(agent, 'patch', '/me/profile', { announcementEmails: false }),
      200,
    );
    expect(res.body.data.user.announcementEmails).toBe(false);
  });

  it('queues only to current, verified, active students of the course who did not opt out', async () => {
    provider.clear();
    const res = expectStatus(
      await call(admin, 'post', '/admin/announcements', {
        courseId,
        subject: 'New module',
        bodyHtml:
          '<p onclick="steal()">Hello <a href="/courses">see all</a></p><script>alert(1)</script><img src="https://evil.example/x.png">',
      }),
      201,
    );
    const announcement = res.body.data;
    expect(announcement.recipientCount).toBe(1);
    expect(announcement.bodyHtml).not.toMatch(/script|onclick|evil/);
    expect(announcement.bodyHtml).toContain('<a href="/courses"');
    const queued = await prisma.notification.findMany({
      where: {
        template: 'announcement',
        dedupeKey: { startsWith: `announcement:${announcement.id}:` },
      },
      select: { userId: true },
    });
    expect(queued.map((row) => row.userId)).toEqual([ids.a]);

    await drain(new Date());
    const [email] = provider.to(emails.a);
    expect(email?.subject).toBe('New module');
    expect(email?.html).toContain('href="http://localhost:5173/courses"');
    expect(email?.html).not.toMatch(/<script|onclick/);
    expect(email?.text).toContain('Hello see all (/courses)');
    expect(email?.text).toContain('/dashboard/profile');

    const list = expectStatus(await call(admin, 'get', '/admin/announcements'), 200);
    const listed = (list.body.data as AdminAnnouncement[]).find(
      (row) => row.id === announcement.id,
    );
    expect(listed?.delivery).toEqual({ queued: 0, sent: 1, failed: 0 });
  });

  it('checks the opt-out again when sending', async () => {
    const res = expectStatus(
      await call(admin, 'post', '/admin/announcements', {
        courseId,
        subject: 'Second note',
        bodyHtml: '<p>Hi</p>',
      }),
      201,
    );
    await prisma.user.update({ where: { id: ids.a }, data: { announcementEmails: false } });
    provider.clear();
    const result = await drain(new Date());
    expect(result.skipped).toBeGreaterThanOrEqual(1);
    expect(provider.to(emails.a)).toHaveLength(0);
    const row = await prisma.notification.findFirstOrThrow({
      where: { dedupeKey: `announcement:${res.body.data.id}:${ids.a}` },
    });
    expect(row).toMatchObject({
      status: 'FAILED',
      lastError: 'Recipient opted out of announcements',
    });
    await prisma.user.update({ where: { id: ids.a }, data: { announcementEmails: true } });
  });

  it('rejects an empty body after sanitizing and unknown courses', async () => {
    expectError(
      await call(admin, 'post', '/admin/announcements', {
        subject: 'Nothing',
        bodyHtml: '<script>alert(1)</script>',
      }),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await call(admin, 'post', '/admin/announcements', {
        courseId: randomUUID(),
        subject: 'Nobody',
        bodyHtml: '<p>x</p>',
      }),
      404,
      'NOT_FOUND',
    );
  });

  it('queues large audiences in batches', async () => {
    const count = ANNOUNCEMENT_BATCH_SIZE + 3;
    await prisma.user.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        email: `${bulkPrefix}-${i}@example.test`,
        name: 'Bulk',
        passwordHash: 'x',
        emailVerifiedAt: new Date(),
      })),
    });
    const users = await prisma.user.findMany({
      where: { email: { startsWith: bulkPrefix } },
      select: { id: true },
    });
    await prisma.enrollment.createMany({
      data: users.map((user) => ({
        userId: user.id,
        courseId: bulkCourseId,
        source: 'MANUAL' as const,
        activeKey: `${user.id}:${bulkCourseId}`,
      })),
    });
    const res = expectStatus(
      await call(admin, 'post', '/admin/announcements', {
        courseId: bulkCourseId,
        subject: 'Everyone in bulk',
        bodyHtml: '<p>Hi all</p>',
      }),
      201,
    );
    expect(res.body.data.recipientCount).toBe(count);
    expect(
      await prisma.notification.count({
        where: { dedupeKey: { startsWith: `announcement:${res.body.data.id}:` }, status: 'QUEUED' },
      }),
    ).toBe(count);
    // Not sent in this test: mark them done so later runs do not deliver them.
    await prisma.notification.deleteMany({
      where: { dedupeKey: { startsWith: `announcement:${res.body.data.id}:` } },
    });
  });
});

describe('expiry reminders', () => {
  it('queues the 7-day and the 1-day reminder once each', async () => {
    const now = new Date();
    const enrollment = await prisma.enrollment.findFirstOrThrow({
      where: { userId: ids.a, courseId, status: 'ACTIVE' },
    });
    const expiresAt = new Date(now.getTime() + 5 * DAY);
    await prisma.enrollment.update({ where: { id: enrollment.id }, data: { expiresAt } });
    const keyOf = (kind: string, at = expiresAt) =>
      `expiry-reminder:${kind}:${enrollment.id}:${at.getTime()}`;

    await notifications.queueExpiryReminders(now);
    await notifications.queueExpiryReminders(now);
    expect(await prisma.notification.count({ where: { dedupeKey: keyOf('7d') } })).toBe(1);
    expect(await prisma.notification.count({ where: { dedupeKey: keyOf('1d') } })).toBe(0);

    const later = new Date(expiresAt.getTime() - 12 * 3_600_000);
    await notifications.queueExpiryReminders(later);
    await notifications.queueExpiryReminders(later);
    expect(await prisma.notification.count({ where: { dedupeKey: keyOf('1d') } })).toBe(1);
    expect(await prisma.notification.count({ where: { dedupeKey: keyOf('7d') } })).toBe(1);

    provider.clear();
    await drain(new Date(Date.now() + 1000));
    const sent = provider.to(emails.a);
    expect(sent).toHaveLength(2);
    expect(sent[0]?.subject).toMatch(/^Your access to notify course ends on /);
    const texts = sent.map((email) => email.text).join(' ');
    expect(texts).toContain('ends in 5 days');
    expect(texts).toContain('ends within a day');
  });

  it('skips enrollments ending later and drops a reminder whose enrollment changed', async () => {
    const now = new Date();
    const enrollment = await prisma.enrollment.findFirstOrThrow({
      where: { userId: ids.a, courseId, status: 'ACTIVE' },
    });
    const far = new Date(now.getTime() + 10 * DAY);
    await prisma.enrollment.update({ where: { id: enrollment.id }, data: { expiresAt: far } });
    await notifications.queueExpiryReminders(now);
    expect(
      await prisma.notification.count({ where: { dedupeKey: { contains: `${far.getTime()}` } } }),
    ).toBe(0);

    // A new end date gets fresh reminders; extended again before sending → not sent.
    const soon = new Date(now.getTime() + 3 * DAY);
    await prisma.enrollment.update({ where: { id: enrollment.id }, data: { expiresAt: soon } });
    await notifications.queueExpiryReminders(now);
    const key = `expiry-reminder:7d:${enrollment.id}:${soon.getTime()}`;
    expect(await prisma.notification.count({ where: { dedupeKey: key } })).toBe(1);
    await prisma.enrollment.update({ where: { id: enrollment.id }, data: { expiresAt: far } });
    provider.clear();
    await drain(new Date(Date.now() + 1000));
    expect(provider.to(emails.a)).toHaveLength(0);
    expect(await prisma.notification.findFirstOrThrow({ where: { dedupeKey: key } })).toMatchObject(
      {
        status: 'FAILED',
      },
    );
  });
});

describe('email outbox', () => {
  it(`retries with backoff and gives up after ${MAX_ATTEMPTS} attempts`, async () => {
    await queueEmails(prisma, [
      {
        template: 'enrollment.confirmed',
        userId: ids.a,
        subject: 'Retry me',
        payload: { name: 'Asha', courseId, courseTitle: 'x', expiresOn: null },
        dedupeKey: `test-retry:${randomUUID()}`,
      },
    ]);
    const row = await prisma.notification.findFirstOrThrow({
      where: { userId: ids.a, subject: 'Retry me' },
    });
    provider.failWith = new Error('provider down');
    let now = new Date();
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      await emailService.sendQueued(500, now);
      const state = await prisma.notification.findUniqueOrThrow({ where: { id: row.id } });
      expect(state.attempts).toBe(attempt);
      if (attempt < MAX_ATTEMPTS) {
        expect(state.status).toBe('QUEUED');
        // 2^n minutes later.
        expect(state.sendAfter.getTime() - now.getTime()).toBe(2 ** attempt * 60_000);
        // Not due yet: a run now changes nothing.
        await emailService.sendQueued(500, now);
        expect(
          (await prisma.notification.findUniqueOrThrow({ where: { id: row.id } })).attempts,
        ).toBe(attempt);
        now = new Date(state.sendAfter.getTime() + 1);
      } else {
        expect(state.status).toBe('FAILED');
        expect(state.lastError).toContain('provider down');
      }
    }
    provider.clear();
  });

  it('puts rows stuck in SENDING back in the queue', async () => {
    await queueEmails(prisma, [
      {
        template: 'enrollment.confirmed',
        userId: ids.a,
        subject: 'Stuck',
        payload: { name: 'Asha', courseId, courseTitle: 'x', expiresOn: null },
      },
    ]);
    const row = await prisma.notification.findFirstOrThrow({
      where: { userId: ids.a, subject: 'Stuck' },
    });
    await prisma.$executeRaw`
      UPDATE notifications SET status = 'SENDING', updatedAt = ${new Date(Date.now() - 3_600_000)}
      WHERE id = ${row.id}`;
    const result = await emailService.sendQueued(500, new Date());
    expect(result.reclaimed).toBeGreaterThanOrEqual(1);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'SENT',
    );
  });
});
