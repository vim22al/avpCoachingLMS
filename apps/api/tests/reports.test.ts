import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CompletionReport,
  CourseReport,
  EnrollmentsReport,
  RefundsReport,
  RevenueReport,
  StudentActivityReport,
} from '@avp/shared';
import {
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  signedInAgent,
  type Agent,
} from './helpers/auth.js';
import { call } from './helpers/courses.js';
import { expectError, learningFixtures } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// Admin reports against crafted data in March 2002 (far from other test data). The range
// ?from=2002-03-01&to=2002-03-31 is [2002-02-28T18:30Z, 2002-03-31T18:30Z) in UTC.

const { app, prisma } = buildTestAppWithDeps();
const fx = learningFixtures(prisma, 'rpt');
const emailFor = emailFactory('rpt');
const emails = { admin: emailFor('admin'), s1: emailFor('s1'), s2: emailFor('s2') };
const ids = {} as Record<keyof typeof emails, string>;
const tag = randomUUID().slice(0, 8).toUpperCase();
const TITLE = '=HYPERLINK("http://evil") "quoted"';
let admin: Agent;
let courseId: string;
let lessons: string[];
const orderIds: string[] = [];
const RANGE = 'from=2002-03-01&to=2002-03-31';
const at = (iso: string) => new Date(iso);

async function paidOrder(total: number, discount: number, paidAt: string, seq: number) {
  const order = await prisma.order.create({
    data: {
      orderNumber: `ORD-RPT-${tag}-${seq}`,
      userId: ids.s1,
      status: 'PAID',
      subtotalPaise: total + discount,
      discountPaise: discount,
      totalPaise: total,
      createdAt: at(paidAt),
      paidAt: at(paidAt),
      items: {
        create: {
          courseId,
          courseTitleSnapshot: TITLE,
          unitPricePaise: total + discount,
          discountPaise: discount,
          finalPricePaise: total,
        },
      },
    },
  });
  orderIds.push(order.id);
  const payment = await prisma.payment.create({
    data: {
      orderId: order.id,
      gatewayPaymentId: `pay_RPT${tag}${seq}`,
      status: 'PAID',
      amountPaise: total,
      currency: 'INR',
      createdAt: at(paidAt),
      capturedAt: at(paidAt),
    },
  });
  return payment.id;
}

async function progress(userId: string, lessonId: string, when: string, completed: boolean) {
  const row = await prisma.lessonProgress.create({
    data: { userId, lessonId, completed, completedAt: completed ? at(when) : null },
  });
  await prisma.$executeRaw`UPDATE lesson_progress SET updatedAt = ${at(when)} WHERE id = ${row.id}`;
}

beforeAll(async () => {
  for (const key of Object.keys(emails) as (keyof typeof emails)[]) {
    const user = await createTestUser(prisma, {
      email: emails[key],
      role: key === 'admin' ? 'ADMIN' : 'STUDENT',
    });
    ids[key] = user.id;
  }
  await prisma.user.update({
    where: { id: ids.s1 },
    data: { createdAt: at('2002-03-01T05:00:00Z') },
  });
  await prisma.user.update({
    where: { id: ids.s2 },
    data: { createdAt: at('2002-03-20T05:00:00Z') },
  });
  const course = await fx.course();
  courseId = course.courseId;
  await prisma.course.update({ where: { id: courseId }, data: { title: TITLE } });
  lessons = [await fx.lesson(course, { type: 'TEXT' }), await fx.lesson(course, { type: 'TEXT' })];

  // First instant of the range (00:00 IST on 1 March).
  const p1 = await paidOrder(1000, 200, '2002-02-28T18:30:00.000Z', 1);
  // Last instant of 10 March IST.
  await paidOrder(500, 0, '2002-03-10T18:29:59.999Z', 2);
  // Just before the range: excluded.
  await paidOrder(9999, 0, '2002-02-28T18:29:59.999Z', 3);
  await prisma.refund.createMany({
    data: [
      {
        paymentId: p1,
        idempotencyKey: `rpt-${tag}-1`,
        amountPaise: 300,
        status: 'PROCESSED',
        reason: 'test',
        revokeEnrollment: false,
        requestedById: ids.admin,
        processedAt: at('2002-03-10T18:30:00.000Z'), // 11 March IST
        createdAt: at('2002-03-10T18:00:00.000Z'),
      },
      {
        paymentId: p1,
        idempotencyKey: `rpt-${tag}-2`,
        amountPaise: 50,
        status: 'FAILED',
        reason: 'test',
        revokeEnrollment: false,
        requestedById: ids.admin,
        createdAt: at('2002-03-15T06:00:00.000Z'),
      },
    ],
  });
  await prisma.enrollment.createMany({
    data: [
      {
        userId: ids.s1,
        courseId,
        source: 'PURCHASE',
        enrolledAt: at('2002-02-28T18:30:00.000Z'),
        activeKey: `${ids.s1}:${courseId}`,
      },
      {
        userId: ids.s2,
        courseId,
        source: 'FREE',
        enrolledAt: at('2002-03-11T04:00:00.000Z'),
        activeKey: `${ids.s2}:${courseId}`,
      },
    ],
  });
  await progress(ids.s1, lessons[0]!, '2002-03-02T04:00:00.000Z', true);
  await progress(ids.s2, lessons[0]!, '2002-03-12T04:00:00.000Z', true);
  await progress(ids.s2, lessons[1]!, '2002-03-12T05:00:00.000Z', true);
  admin = await signedInAgent(app, emails.admin);
});

afterAll(async () => {
  await prisma.refund.deleteMany({ where: { payment: { orderId: { in: orderIds } } } });
  await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  await fx.cleanup(Object.values(ids));
  await deleteTestUsers(prisma, Object.values(emails));
  await disconnectTestPrisma();
});

describe('admin reports', () => {
  it('revenue by IST day, with exact range edges', async () => {
    const res = expectStatus(await call(admin, 'get', `/admin/reports/revenue?${RANGE}`), 200);
    const report = res.body.data as RevenueReport;
    expect(report.range).toEqual({
      from: '2002-02-28T18:30:00.000Z',
      to: '2002-03-31T18:30:00.000Z',
      timeZone: 'Asia/Kolkata',
      groupBy: 'day',
    });
    expect(report.rows).toHaveLength(31);
    const day = (d: string) => report.rows.find((row) => row.period === d);
    expect(day('2002-03-01')).toMatchObject({
      grossSalesPaise: 1000,
      capturedPayments: 1,
      discountsGivenPaise: 200,
      paidOrders: 1,
    });
    expect(day('2002-03-10')).toMatchObject({ grossSalesPaise: 500, refundsPaise: 0 });
    expect(day('2002-03-11')).toMatchObject({ refundsPaise: 300, netCollectedPaise: -300 });
    expect(report.totals).toEqual({
      grossSalesPaise: 1500,
      capturedPayments: 2,
      refundsPaise: 300,
      refundsProcessed: 1,
      netCollectedPaise: 1200,
      discountsGivenPaise: 200,
      paidOrders: 2,
    });
  });

  it('groups by week (Monday start, clipped) and month', async () => {
    const weeks = expectStatus(
      await call(admin, 'get', `/admin/reports/revenue?${RANGE}&groupBy=week`),
      200,
    ).body.data as RevenueReport;
    expect(weeks.rows[0]).toMatchObject({
      period: '2002-02-25',
      from: '2002-02-28T18:30:00.000Z',
      grossSalesPaise: 1000,
    });
    expect(weeks.rows.find((row) => row.period === '2002-03-04')?.grossSalesPaise).toBe(500);
    const months = expectStatus(
      await call(admin, 'get', `/admin/reports/revenue?${RANGE}&groupBy=month`),
      200,
    ).body.data as RevenueReport;
    expect(months.rows).toHaveLength(1);
    expect(months.rows[0]).toMatchObject({ period: '2002-03-01', netCollectedPaise: 1200 });
    expectError(
      await call(admin, 'get', `/admin/reports/revenue?${RANGE}&groupBy=year`),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('enrollments by source, activity and refunds', async () => {
    const enrollments = expectStatus(
      await call(admin, 'get', `/admin/reports/enrollments?${RANGE}`),
      200,
    ).body.data as EnrollmentsReport;
    expect(enrollments.totals).toEqual({ PURCHASE: 1, FREE: 1, MANUAL: 0, total: 2 });
    expect(enrollments.rows.find((r) => r.period === '2002-03-01')?.PURCHASE).toBe(1);

    const activity = expectStatus(
      await call(admin, 'get', `/admin/reports/students/activity?${RANGE}`),
      200,
    ).body.data as StudentActivityReport;
    expect(activity.totals).toEqual({ activeLearners: 2, lessonsCompleted: 3, newStudents: 2 });
    expect(activity.rows.find((r) => r.period === '2002-03-12')).toMatchObject({
      activeLearners: 1,
      lessonsCompleted: 2,
    });

    const refunds = expectStatus(await call(admin, 'get', `/admin/reports/refunds?${RANGE}`), 200)
      .body.data as RefundsReport;
    expect(refunds.totals).toEqual({ refundsProcessed: 1, refundsPaise: 300, refundsFailed: 1 });
  });

  it('course popularity and completion (cohort enrolled in the range)', async () => {
    const courses = expectStatus(
      await call(admin, 'get', `/admin/reports/courses?${RANGE}&pageSize=100&sort=-revenue`),
      200,
    ).body as CourseReport;
    const row = courses.data.find((r) => r.course.id === courseId);
    expect(row).toMatchObject({
      enrollments: 2,
      salesPaise: 1500,
      refundsPaise: 300,
      netPaise: 1200,
      publishedLessons: 2,
      learners: 2,
      completedLearners: 1,
      completionPercent: 50,
      averageProgressPercent: 75,
    });
    const completion = expectStatus(
      await call(admin, 'get', `/admin/reports/completion?${RANGE}&pageSize=100`),
      200,
    ).body as CompletionReport;
    expect(completion.data.find((r) => r.course.id === courseId)).toMatchObject({
      learners: 2,
      completionPercent: 50,
    });
    expect(completion.totals.learners).toBeGreaterThanOrEqual(2);
  });

  it('exports formula-safe CSV', async () => {
    const revenue = expectStatus(
      await call(admin, 'get', `/admin/reports/revenue.csv?${RANGE}`),
      200,
    );
    expect(revenue.headers['content-type']).toMatch(/^text\/csv/);
    expect(revenue.headers['content-disposition']).toMatch(/attachment; filename="revenue-/);
    const lines = revenue.text.replace(/^\uFEFF/, '').split('\r\n');
    expect(lines[0]).toContain('"Gross sales (INR)"');
    expect(lines[1]).toBe(
      '"2002-03-01","2002-02-28T18:30:00.000Z","2002-03-01T18:30:00.000Z",10,1,0,0,10,2,1',
    );
    expect(lines.find((line) => line.startsWith('"2002-03-11"'))).toContain(',-3,');

    const courses = expectStatus(
      await call(admin, 'get', `/admin/reports/courses.csv?${RANGE}`),
      200,
    );
    expect(courses.text).toContain(`"'=HYPERLINK(""http://evil"") ""quoted"""`);
    expect(courses.text).not.toMatch(/(^|,)"=HYPERLINK/m);
    for (const path of [
      'enrollments.csv',
      'students/activity.csv',
      'refunds.csv',
      'completion.csv',
    ]) {
      expectStatus(await call(admin, 'get', `/admin/reports/${path}?${RANGE}`), 200);
    }
    const audit = await prisma.auditLog.count({
      where: { action: 'reports.export', actorUserId: ids.admin },
    });
    expect(audit).toBe(6);
  });
});
