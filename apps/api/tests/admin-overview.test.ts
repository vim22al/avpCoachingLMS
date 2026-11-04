import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminOverview } from '@avp/shared';
import {
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  signedInAgent,
  type Agent,
} from './helpers/auth.js';
import { call, deleteTestCourses } from './helpers/courses.js';
import { expectError, learningFixtures } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// GET /admin/overview against a crafted dataset in March 2001 (far from any other test data).
// Range ?from=2001-03-01&to=2001-03-31 means IST days: [2001-02-28T18:30Z, 2001-03-31T18:30Z).

const { app, prisma } = buildTestAppWithDeps();
const fx = learningFixtures(prisma, 'kpi');
const emailFor = emailFactory('kpi');
const emails = {
  admin: emailFor('admin'),
  s1: emailFor('s1'),
  s2: emailFor('s2'),
  s3: emailFor('s3'),
};
const users = {} as Record<keyof typeof emails, string>;
let admin: Agent;
const tag = randomUUID().slice(0, 8).toUpperCase();

const at = (iso: string) => new Date(iso);
// IST edges of the range.
const RANGE_START = '2001-02-28T18:30:00.000Z'; // 2001-03-01 00:00 IST
const RANGE_END = '2001-03-31T18:30:00.000Z'; // 2001-04-01 00:00 IST (exclusive)
const JUST_BEFORE_START = '2001-02-28T18:29:59.999Z';
const JUST_BEFORE_END = '2001-03-31T18:29:59.999Z';

let seq = 0;
async function order(input: {
  total: number;
  discount?: number;
  status: 'PENDING' | 'PAID' | 'FAILED' | 'PARTIALLY_REFUNDED' | 'REFUNDED';
  createdAt: string;
  paidAt?: string;
  payment?: {
    status: 'PAID' | 'FAILED' | 'PARTIALLY_REFUNDED' | 'REFUNDED';
    capturedAt?: string;
    refunded?: number;
  };
}) {
  seq += 1;
  const row = await prisma.order.create({
    data: {
      orderNumber: `ORD-KPI-${tag}-${seq}`,
      userId: users.s1,
      status: input.status,
      subtotalPaise: input.total + (input.discount ?? 0),
      discountPaise: input.discount ?? 0,
      totalPaise: input.total,
      createdAt: at(input.createdAt),
      paidAt: input.paidAt ? at(input.paidAt) : null,
    },
  });
  let paymentId: string | null = null;
  if (input.payment) {
    const payment = await prisma.payment.create({
      data: {
        orderId: row.id,
        gatewayPaymentId: `pay_KPI${tag}${seq}`,
        status: input.payment.status,
        amountPaise: input.total,
        amountRefundedPaise: input.payment.refunded ?? 0,
        currency: 'INR',
        createdAt: at(input.createdAt),
        capturedAt: input.payment.capturedAt ? at(input.payment.capturedAt) : null,
      },
    });
    paymentId = payment.id;
  }
  return { orderId: row.id, paymentId };
}

async function refund(
  paymentId: string,
  amountPaise: number,
  status: 'PENDING' | 'PROCESSED' | 'FAILED',
  processedAt: string | null,
) {
  await prisma.refund.create({
    data: {
      paymentId,
      idempotencyKey: `kpi-${tag}-${randomUUID()}`,
      amountPaise,
      status,
      reason: 'test',
      revokeEnrollment: false,
      requestedById: users.admin,
      processedAt: processedAt ? at(processedAt) : null,
    },
  });
}

/** Removes KPI fixtures left by an interrupted earlier run (they would skew the totals). */
async function purgeStaleFixtures() {
  const orders = await prisma.order.findMany({
    where: { orderNumber: { startsWith: 'ORD-KPI-' } },
    select: { id: true },
  });
  const orderIds = orders.map((o) => o.id);
  await prisma.refund.deleteMany({ where: { payment: { orderId: { in: orderIds } } } });
  await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  const staleUsers = await prisma.user.findMany({
    where: { email: { startsWith: 'kpi-', endsWith: '@example.test' } },
    select: { id: true, email: true },
  });
  const staleIds = staleUsers.map((u) => u.id);
  await prisma.lessonProgress.deleteMany({ where: { userId: { in: staleIds } } });
  await prisma.enrollment.deleteMany({ where: { userId: { in: staleIds } } });
  const courses = await prisma.course.findMany({
    where: { slug: { startsWith: 'kpi-' } },
    select: { id: true },
  });
  await deleteTestCourses(
    prisma,
    courses.map((c) => c.id),
  );
  await deleteTestUsers(
    prisma,
    staleUsers.map((u) => u.email),
  );
}

beforeAll(async () => {
  await purgeStaleFixtures();
  users.admin = (await createTestUser(prisma, { email: emails.admin, role: 'ADMIN' })).id;
  users.s1 = (await createTestUser(prisma, { email: emails.s1 })).id;
  users.s2 = (await createTestUser(prisma, { email: emails.s2 })).id;
  users.s3 = (await createTestUser(prisma, { email: emails.s3 })).id;
  // Signups: s1 inside, s2 one millisecond before the IST start, s3 exactly at it.
  await prisma.user.update({
    where: { id: users.s1 },
    data: { createdAt: at('2001-03-10T06:00:00Z') },
  });
  await prisma.user.update({ where: { id: users.s2 }, data: { createdAt: at(JUST_BEFORE_START) } });
  await prisma.user.update({ where: { id: users.s3 }, data: { createdAt: at(RANGE_START) } });
  admin = await signedInAgent(app, emails.admin);

  // O1 paid with a coupon discount; its refund is still PENDING (not counted).
  const o1 = await order({
    total: 10_000,
    discount: 1_000,
    status: 'PAID',
    createdAt: '2001-03-05T06:00:00Z',
    paidAt: '2001-03-05T06:00:00Z',
    payment: { status: 'PAID', capturedAt: '2001-03-05T06:00:00Z' },
  });
  await refund(o1.paymentId!, 1_000, 'PENDING', null);
  // O2 partially refunded inside the range; a FAILED refund attempt is not counted.
  const o2 = await order({
    total: 20_000,
    status: 'PARTIALLY_REFUNDED',
    createdAt: '2001-03-06T06:00:00Z',
    paidAt: '2001-03-06T06:00:00Z',
    payment: { status: 'PARTIALLY_REFUNDED', capturedAt: '2001-03-06T06:00:00Z', refunded: 5_000 },
  });
  await refund(o2.paymentId!, 5_000, 'PROCESSED', '2001-03-07T06:00:00Z');
  await refund(o2.paymentId!, 2_000, 'FAILED', '2001-03-07T07:00:00Z');
  // O3 fully refunded, but the refund was processed after the range (2001-04-01 00:00 IST).
  const o3 = await order({
    total: 30_000,
    discount: 5_000,
    status: 'REFUNDED',
    createdAt: '2001-03-08T06:00:00Z',
    paidAt: '2001-03-08T06:00:00Z',
    payment: { status: 'REFUNDED', capturedAt: '2001-03-08T06:00:00Z', refunded: 30_000 },
  });
  await refund(o3.paymentId!, 30_000, 'PROCESSED', RANGE_END);
  // O4 failed payment.
  await order({
    total: 40_000,
    status: 'FAILED',
    createdAt: '2001-03-09T06:00:00Z',
    payment: { status: 'FAILED' },
  });
  // O5 free through a 100 % coupon: no payment row.
  await order({
    total: 0,
    discount: 15_000,
    status: 'PAID',
    createdAt: '2001-03-10T06:00:00Z',
    paidAt: '2001-03-10T06:00:00Z',
  });
  // O6 paid in the last millisecond of 31 March IST.
  await order({
    total: 50_000,
    status: 'PAID',
    createdAt: JUST_BEFORE_END,
    paidAt: JUST_BEFORE_END,
    payment: { status: 'PAID', capturedAt: JUST_BEFORE_END },
  });
  // O7 paid in the last millisecond of 28 February IST: outside.
  await order({
    total: 60_000,
    status: 'PAID',
    createdAt: JUST_BEFORE_START,
    paidAt: JUST_BEFORE_START,
    payment: { status: 'PAID', capturedAt: JUST_BEFORE_START },
  });
  // O8 still pending.
  await order({ total: 70_000, status: 'PENDING', createdAt: '2001-03-12T06:00:00Z' });

  // Enrollments: one per source inside the range, one just after it.
  const sources = ['PURCHASE', 'FREE', 'MANUAL'] as const;
  for (const [index, source] of sources.entries()) {
    const { courseId } = await fx.course();
    await prisma.enrollment.create({
      data: {
        userId: users.s1,
        courseId,
        source,
        status: 'EXPIRED',
        enrolledAt: at(`2001-03-1${index}T06:00:00Z`),
      },
    });
  }
  const late = await fx.course();
  await prisma.enrollment.create({
    data: {
      userId: users.s3,
      courseId: late.courseId,
      source: 'FREE',
      status: 'EXPIRED',
      enrolledAt: at(RANGE_END),
    },
  });

  // Learning activity: s1 and s3 inside, s2 before, the admin inside (not a student).
  const lessonId = await fx.lesson(late, { type: 'TEXT' });
  const progress = async (userId: string, when: string) =>
    prisma.lessonProgress.create({
      data: { userId, lessonId, createdAt: at(when), updatedAt: at(when) },
    });
  await progress(users.s1, '2001-03-15T06:00:00Z');
  await progress(users.s2, '2001-02-20T06:00:00Z');
  await progress(users.s3, '2001-03-20T06:00:00Z');
  await progress(users.admin, '2001-03-20T06:00:00Z');
}, 120_000);

afterAll(async () => {
  const studentIds = [users.s1, users.s2, users.s3];
  const orders = await prisma.order.findMany({
    where: { userId: { in: studentIds } },
    select: { id: true },
  });
  const orderIds = orders.map((o) => o.id);
  await prisma.refund.deleteMany({ where: { payment: { orderId: { in: orderIds } } } });
  await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  await fx.cleanup(Object.values(users));
  await deleteTestUsers(prisma, Object.values(emails));
  await disconnectTestPrisma();
}, 60_000);

async function overview(query: string): Promise<AdminOverview> {
  const res = expectStatus(await call(admin, 'get', `/admin/overview${query}`), 200);
  return (res.body as { data: AdminOverview }).data;
}

describe('GET /admin/overview', () => {
  it('computes PRD §5 metrics over IST calendar days', async () => {
    const data = await overview('?from=2001-03-01&to=2001-03-31');
    expect(data.range).toEqual({ from: RANGE_START, to: RANGE_END, timeZone: 'Asia/Kolkata' });
    expect(data.sales).toEqual({
      // O1–O6 and O8, any status.
      orderValuePaise: 10_000 + 20_000 + 30_000 + 40_000 + 0 + 50_000 + 70_000,
      ordersCreated: 7,
      // Captured in range, including payments refunded since (O1, O2, O3, O6).
      grossSalesPaise: 110_000,
      capturedPayments: 4,
      // Only PROCESSED refunds by processed date (O2's 5 000; O3's lands on 1 April IST).
      refundsPaise: 5_000,
      refundsProcessed: 1,
      netCollectedPaise: 105_000,
      // Orders paid in range: O1 1 000 + O3 5 000 + O5 15 000.
      discountsGivenPaise: 21_000,
      settlementPaise: null,
    });
    expect(data.orders).toEqual({
      paidOrders: 4,
      freeOrders: 1,
      failedPayments: 1,
      // 4 of the 6 orders with an amount due were paid.
      checkoutConversionPercent: 66.7,
    });
    expect(data.enrollments).toEqual({
      newEnrollments: 3,
      bySource: { PURCHASE: 1, FREE: 1, MANUAL: 1 },
    });
    expect(data.students.newStudents).toBe(2);
    expect(data.students.activeLearners).toBe(2);
    expect(data.notComputed).toEqual(['settlement']);
    expect(data.students.totalStudents).toBeGreaterThanOrEqual(3);
    expect(data.recentSignups.length).toBeGreaterThan(0);
    expect(Array.isArray(data.recentOrders)).toBe(true);
  });

  it('accepts ISO instants with offsets (same range as the IST dates)', async () => {
    const data = await overview(
      `?from=${encodeURIComponent('2001-03-01T00:00:00+05:30')}&to=${encodeURIComponent('2001-04-01T00:00:00+05:30')}`,
    );
    expect(data.range.from).toBe(RANGE_START);
    expect(data.range.to).toBe(RANGE_END);
    expect(data.sales.grossSalesPaise).toBe(110_000);
  });

  it('moves boundary rows with the range', async () => {
    // One UTC day earlier both ways: O7 (28 Feb 23:59 IST) is in, O6 (31 Mar 23:59 IST) is out.
    const data = await overview('?from=2001-02-28&to=2001-03-30');
    expect(data.sales.grossSalesPaise).toBe(110_000 - 50_000 + 60_000);
    expect(data.students.newStudents).toBe(3);
  });

  it('defaults to the last 30 IST days and validates the range', async () => {
    const data = await overview('');
    expect(data.range.from.endsWith('T18:30:00.000Z')).toBe(true);
    const days = (Date.parse(data.range.to) - Date.parse(data.range.from)) / 86_400_000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThanOrEqual(30);

    expectError(
      await call(admin, 'get', '/admin/overview?from=2001-03-05&to=2001-03-01'),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await call(admin, 'get', '/admin/overview?from=1990-01-01&to=2001-01-01'),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await call(admin, 'get', '/admin/overview?from=yesterday'),
      400,
      'VALIDATION_ERROR',
    );
    expectError(await call(admin, 'get', '/admin/overview?extra=1'), 400, 'VALIDATION_ERROR');
  });

  it('lists paid orders without an enrollment until one exists (not range-bound)', async () => {
    // Paid in 2099, so it is the newest such order whatever else the database holds.
    const fresh = await order({
      total: 9_900,
      status: 'PAID',
      createdAt: '2099-01-01T00:00:00Z',
      paidAt: '2099-01-01T00:00:00Z',
      payment: { status: 'PAID', capturedAt: '2099-01-01T00:00:00Z' },
    });
    const listed = (await overview('?from=2001-03-01&to=2001-03-31')).paidWithoutEnrollment;
    expect(listed.orders[0]?.id).toBe(fresh.orderId);
    // O1, O2, O5, O6 and O7 hold money without an enrollment too; O3 (refunded), O4 (failed)
    // and O8 (pending) never count.
    expect(listed.count).toBeGreaterThanOrEqual(6);
    for (const item of listed.orders) {
      expect(['PAID', 'PARTIALLY_REFUNDED']).toContain(item.status);
    }

    const { courseId } = await fx.course();
    const enrollment = await prisma.enrollment.create({
      data: {
        userId: users.s1,
        courseId,
        orderId: fresh.orderId,
        source: 'PURCHASE',
        // Any enrollment from the order settles it, even one that has ended since.
        status: 'EXPIRED',
        enrolledAt: at('2099-01-01T00:00:00Z'),
      },
    });
    try {
      const after = (await overview('?from=2001-03-01&to=2001-03-31')).paidWithoutEnrollment;
      expect(after.count).toBe(listed.count - 1);
      expect(after.orders.map((item) => item.id)).not.toContain(fresh.orderId);
    } finally {
      await prisma.enrollment.delete({ where: { id: enrollment.id } });
    }
  });
});
