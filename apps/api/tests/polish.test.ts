import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import { learningFixtures } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// Additive fields from the Phase 7–8 notes: course slugs on checkout orders, my orders and the
// lesson API, and `codeLocked` on admin coupons.

const { app, prisma } = buildTestAppWithDeps();
const fx = learningFixtures(prisma, 'polish');
const emailFor = emailFactory('polish');
const emails = { admin: emailFor('admin'), student: emailFor('student') };
const ids = {} as Record<keyof typeof emails, string>;
const tag = randomUUID().slice(0, 8).toUpperCase();
let admin: Agent;
let student: Agent;
let courseId: string;
let slug: string;
let lessonId: string;
let orderId: string;
const couponIds: string[] = [];

beforeAll(async () => {
  for (const key of Object.keys(emails) as (keyof typeof emails)[]) {
    ids[key] = (
      await createTestUser(prisma, {
        email: emails[key],
        role: key === 'admin' ? 'ADMIN' : 'STUDENT',
      })
    ).id;
  }
  const course = await fx.course();
  courseId = course.courseId;
  slug = (await prisma.course.findUniqueOrThrow({ where: { id: courseId } })).slug;
  lessonId = await fx.lesson(course, { type: 'TEXT' });
  await fx.enroll(ids.student, courseId);
  const order = await prisma.order.create({
    data: {
      orderNumber: `ORD-POL-${tag}`,
      userId: ids.student,
      status: 'PENDING',
      subtotalPaise: 100,
      totalPaise: 100,
      items: {
        create: {
          courseId,
          courseTitleSnapshot: 'Snapshot',
          unitPricePaise: 100,
          finalPricePaise: 100,
        },
      },
    },
  });
  orderId = order.id;
  for (const suffix of ['USED', 'FRESH']) {
    const coupon = await prisma.coupon.create({
      data: { code: `POL${tag}${suffix}`, type: 'PERCENT', percentOff: 10 },
    });
    couponIds.push(coupon.id);
  }
  await prisma.couponRedemption.create({
    data: {
      couponId: couponIds[0]!,
      userId: ids.student,
      orderId,
      status: 'RELEASED',
      discountPaise: 0,
    },
  });
  admin = await signedInAgent(app, emails.admin);
  student = await signedInAgent(app, emails.student);
});

afterAll(async () => {
  await prisma.couponRedemption.deleteMany({ where: { couponId: { in: couponIds } } });
  await prisma.coupon.deleteMany({ where: { id: { in: couponIds } } });
  await prisma.orderItem.deleteMany({ where: { orderId } });
  await prisma.order.deleteMany({ where: { id: orderId } });
  await fx.cleanup(Object.values(ids));
  await deleteTestUsers(prisma, Object.values(emails));
  await disconnectTestPrisma();
});

describe('course slugs', () => {
  it('are on checkout orders, my orders and the lesson API', async () => {
    const order = expectStatus(await student.get(`${API}/checkout/orders/${orderId}`), 200);
    expect(order.body.data.courseSlug).toBe(slug);
    const mine = expectStatus(await student.get(`${API}/me/orders`), 200);
    expect(mine.body.data[0].items[0].courseSlug).toBe(slug);
    const lesson = expectStatus(await student.get(`${API}/learn/lessons/${lessonId}`), 200);
    expect(lesson.body.data.courseSlug).toBe(slug);
    const course = expectStatus(await student.get(`${API}/learn/courses/${courseId}`), 200);
    expect(course.body.data.course.slug).toBe(slug);
  });
});

describe('admin coupons', () => {
  it('report codeLocked once any redemption exists (even a released one)', async () => {
    const used = expectStatus(await call(admin, 'get', `/admin/coupons/${couponIds[0]}`), 200);
    expect(used.body.data).toMatchObject({ codeLocked: true, reservedCount: 0, confirmedCount: 0 });
    const fresh = expectStatus(await call(admin, 'get', `/admin/coupons/${couponIds[1]}`), 200);
    expect(fresh.body.data.codeLocked).toBe(false);
    // The server rule matches: the locked code cannot change.
    const res = await call(admin, 'patch', `/admin/coupons/${couponIds[0]}`, {
      code: `POL${tag}NEW`,
    });
    expect(res.status).toBe(409);
  });
});
