import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminCoupon,
  AdminCouponListResponse,
  AdminOrderDetail,
  AdminOverview,
  AdminOrderListResponse,
  AdminPaymentListResponse,
  CheckoutOrder,
  CheckoutQuote,
  CreateOrderResponse,
  CreateRefundResponse,
  MockPayResponse,
} from '@avp/shared';
import { createLogger } from '../src/config/logger.js';
import { parseEnv } from '../src/config/env.js';
import { newCertificateNumber } from '../src/modules/certificates/certificates.service.js';
import { createEmailService } from '../src/modules/email/email.service.js';
import {
  createPaymentService,
  deleteExpiredAuthRecords,
} from '../src/modules/payments/payments.service.js';
import type { GatewayPayment, GatewayRefund } from '../src/providers/payment/index.js';
import {
  MOCK_RAZORPAY_KEY_ID,
  MOCK_RAZORPAY_KEY_SECRET,
  MOCK_RAZORPAY_WEBHOOK_SECRET,
} from '../src/providers/payment/mock-payment-gateway.js';
import { checkoutSignature } from '../src/providers/payment/razorpay-signatures.js';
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
import { expectError, learningFixtures } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma, TEST_ENV_SOURCE } from './helpers/test-app.js';

// Payments, coupons, refunds and payment jobs (docs/TESTING.md §2 "Payments", ARCHITECTURE.md
// §6). Razorpay is the mock gateway, which signs with test secrets through the same HMAC code
// as the real one, so every signature check here is real.

const { app, prisma, payments: gateway, emails: mailbox } = buildTestAppWithDeps();
const fx = learningFixtures(prisma, 'pay');
const emailFor = emailFactory('pay');
const PRICE = 49_900;
const CRLF = '\r\n';

const people = ['admin', 'alice', 'bob', 'carol', 'dave', 'erin', 'unverified'] as const;
const racers = Array.from({ length: 5 }, (_, i) => `racer${i}`);
type Who = (typeof people)[number];
const emails = Object.fromEntries(
  [...people, ...racers].map((who) => [who, emailFor(who)]),
) as Record<string, string>;
const users = {} as Record<string, string>;
const agents = {} as Record<string, Agent>;
const couponIds: string[] = [];
const webhookEventIds: string[] = [];
const runTag = randomUUID().slice(0, 6).toUpperCase();
let couponSeq = 0;

const env = parseEnv(TEST_ENV_SOURCE);
const logger = createLogger(env);
const paymentService = createPaymentService({
  prisma,
  gateway,
  logger,
  emailService: createEmailService({ prisma, provider: mailbox, logger, env }),
  env,
});

async function paidCourse(input: Parameters<typeof fx.course>[0] = {}) {
  const course = await fx.course({ pricePaise: PRICE, ...input });
  const lessonId = await fx.lesson(course, { videoAssetId: await fx.video(users.admin!) });
  return { ...course, lessonId };
}

async function createOrder(who: string, courseId: string, couponCode?: string) {
  return call(agents[who]!, 'post', '/checkout/orders', {
    courseId,
    ...(couponCode ? { couponCode } : {}),
  });
}

async function placeOrder(who: string, courseId: string, couponCode?: string) {
  const res = await createOrder(who, courseId, couponCode);
  return (expectStatus(res, 201).body as { data: CreateOrderResponse }).data;
}

function gatewayOrderIdOf(order: CreateOrderResponse): string {
  if (!order.razorpay) throw new Error('order has no gateway part');
  return order.razorpay.orderId;
}

async function verify(
  who: Who,
  order: CreateOrderResponse,
  payment: { id: string },
  signature: string,
) {
  return call(agents[who]!, 'post', '/checkout/verify', {
    orderId: order.orderId,
    razorpay_order_id: gatewayOrderIdOf(order),
    razorpay_payment_id: payment.id,
    razorpay_signature: signature,
  });
}

function sendWebhook(
  event: string,
  entities: { payment?: GatewayPayment; refund?: GatewayRefund },
  options: { eventId?: string; signature?: string } = {},
) {
  const delivery = gateway.webhook(event, entities, options.eventId);
  webhookEventIds.push(delivery.eventId);
  return (
    request(app)
      .post(`${API}/webhooks/razorpay`)
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', options.signature ?? delivery.signature)
      .set('X-Razorpay-Event-Id', delivery.eventId)
      // As a string: supertest would JSON-encode a Buffer. Same bytes for this ASCII payload.
      .send(delivery.rawBody.toString('utf8'))
  );
}

async function orderRow(orderId: string) {
  return prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { payments: true, enrollments: true, redemption: true },
  });
}

async function newCoupon(body: Record<string, unknown>): Promise<AdminCoupon> {
  couponSeq += 1;
  const res = await call(agents.admin!, 'post', '/admin/coupons', {
    code: `T${runTag}${couponSeq}`,
    type: 'PERCENT',
    percentOff: 10,
    ...body,
  });
  const coupon = (expectStatus(res, 201).body as { data: AdminCoupon }).data;
  couponIds.push(coupon.id);
  return coupon;
}

/** A paid, verified order of `who` for a new course. */
async function paidOrder(who: Who) {
  const course = await paidCourse();
  const order = await placeOrder(who, course.courseId);
  const { payment, signature } = gateway.simulatePayment(gatewayOrderIdOf(order));
  expectStatus(await verify(who, order, payment, signature), 200);
  const row = await prisma.payment.findUniqueOrThrow({ where: { gatewayPaymentId: payment.id } });
  return { course, order, payment, paymentRow: row };
}

beforeAll(async () => {
  for (const who of [...people, ...racers]) {
    const user = await createTestUser(prisma, {
      email: emails[who]!,
      name: who === 'erin' ? '=HYPERLINK("http://evil.example","x")' : `Student ${who}`,
      role: who === 'admin' ? 'ADMIN' : 'STUDENT',
      verified: who !== 'unverified',
    });
    users[who] = user.id;
    agents[who] = await signedInAgent(app, emails[who]!);
  }
}, 120_000);

afterAll(async () => {
  const userIds = Object.values(users);
  const orders = await prisma.order.findMany({
    where: { userId: { in: userIds } },
    select: { id: true },
  });
  const orderIds = orders.map((o) => o.id);
  const refunds = await prisma.refund.findMany({
    where: { payment: { orderId: { in: orderIds } } },
    select: { id: true },
  });
  await prisma.auditLog.deleteMany({ where: { entityId: { in: refunds.map((r) => r.id) } } });
  await prisma.refund.deleteMany({ where: { id: { in: refunds.map((r) => r.id) } } });
  await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.couponRedemption.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.enrollment.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  await prisma.coupon.deleteMany({ where: { id: { in: couponIds } } });
  await prisma.webhookEvent.deleteMany({
    where: { provider: 'RAZORPAY', eventId: { in: webhookEventIds } },
  });
  await prisma.certificate.deleteMany({ where: { userId: { in: userIds } } });
  await fx.cleanup(userIds);
  await deleteTestUsers(prisma, Object.values(emails));
  await disconnectTestPrisma();
}, 120_000);

describe('POST /checkout/orders', () => {
  it('prices on the server and returns Checkout options with the key id only', async () => {
    const course = await paidCourse({ salePricePaise: 39_900 });
    const order = await placeOrder('alice', course.courseId);
    expect(order).toMatchObject({
      status: 'PENDING',
      subtotalPaise: 39_900,
      discountPaise: 0,
      totalPaise: 39_900,
      currency: 'INR',
    });
    expect(order.orderNumber).toMatch(/^ORD-\d{4}-[A-Z0-9]{8}$/);
    expect(order.razorpay).toMatchObject({
      gateway: 'mock',
      keyId: MOCK_RAZORPAY_KEY_ID,
      amount: 39_900,
      currency: 'INR',
      prefill: { email: emails.alice },
    });
    const text = JSON.stringify(order);
    expect(text).not.toContain(MOCK_RAZORPAY_KEY_SECRET);
    expect(text).not.toContain(MOCK_RAZORPAY_WEBHOOK_SECRET);
    const row = await orderRow(order.orderId);
    expect(row).toMatchObject({ status: 'PENDING', totalPaise: 39_900, userId: users.alice });
    expect(row.gatewayOrderId).toBe(gatewayOrderIdOf(order));
    expect(gateway.orders.get(gatewayOrderIdOf(order))).toMatchObject({
      amountPaise: 39_900,
      receipt: order.orderNumber,
    });
  });

  it('never accepts a client amount', async () => {
    const course = await paidCourse();
    const res = await call(agents.alice!, 'post', '/checkout/orders', {
      courseId: course.courseId,
      totalPaise: 100,
    });
    expectError(res, 400, 'VALIDATION_ERROR');
  });

  it('refuses unverified students, enrolled students, free and unpublished courses', async () => {
    const course = await paidCourse();
    expectError(await createOrder('unverified', course.courseId), 403, 'EMAIL_NOT_VERIFIED');
    await fx.enroll(users.bob!, course.courseId);
    expectError(await createOrder('bob', course.courseId), 409, 'ALREADY_ENROLLED');
    const free = await paidCourse({ pricePaise: 0 });
    expectError(await createOrder('alice', free.courseId), 409, 'ILLEGAL_STATE');
    const draft = await paidCourse({ status: 'DRAFT' });
    expectError(await createOrder('alice', draft.courseId), 404, 'NOT_FOUND');
    const once = await paidCourse({ allowRepurchase: false });
    await fx.enroll(users.carol!, once.courseId, 'EXPIRED');
    expectError(await createOrder('carol', once.courseId), 409, 'REPURCHASE_NOT_ALLOWED');
  });

  it('refuses a fixed-date course whose access has ended, before any money is taken', async () => {
    const course = await paidCourse();
    await prisma.course.update({
      where: { id: course.courseId },
      data: { accessPolicy: 'FIXED_DATE', accessEndsAt: new Date(Date.now() - 60_000) },
    });
    const quote = await call(agents.alice!, 'post', '/checkout/quote', {
      courseId: course.courseId,
    });
    expectError(quote, 409, 'ILLEGAL_STATE');
    const res = await createOrder('alice', course.courseId);
    expectError(res, 409, 'ILLEGAL_STATE');
    expect(res.body.error.message).toBe('The access period of this course has ended.');
    const orders = await prisma.order.count({
      where: { items: { some: { courseId: course.courseId } } },
    });
    expect(orders).toBe(0);
  });

  it('cancels the student’s earlier unpaid order for the same course', async () => {
    const course = await paidCourse();
    const first = await placeOrder('dave', course.courseId);
    const second = await placeOrder('dave', course.courseId);
    expect((await orderRow(first.orderId)).status).toBe('CANCELLED');
    expect((await orderRow(second.orderId)).status).toBe('PENDING');
  });

  it('cancels the order and answers 502 when the gateway is down', async () => {
    const course = await paidCourse();
    gateway.failing = true;
    try {
      expectError(await createOrder('alice', course.courseId), 502, 'PROVIDER_ERROR');
    } finally {
      gateway.failing = false;
    }
    const orders = await prisma.order.findMany({
      where: { userId: users.alice, items: { some: { courseId: course.courseId } } },
    });
    expect(orders.map((o) => o.status)).toEqual(['CANCELLED']);
  });
});

describe('POST /checkout/verify', () => {
  it('accepts a correct signature, marks the order PAID and enrolls once', async () => {
    mailbox.clear();
    const course = await paidCourse();
    const order = await placeOrder('alice', course.courseId);
    const { payment, signature } = gateway.simulatePayment(gatewayOrderIdOf(order));
    const res = expectStatus(await verify('alice', order, payment, signature), 200);
    expect(res.body.data).toEqual({ orderStatus: 'PAID' });
    // Repeating the call changes nothing.
    expectStatus(await verify('alice', order, payment, signature), 200);

    const row = await orderRow(order.orderId);
    expect(row.status).toBe('PAID');
    expect(row.paidAt).toBeInstanceOf(Date);
    expect(row.payments).toHaveLength(1);
    expect(row.payments[0]).toMatchObject({ status: 'PAID', amountPaise: PRICE });
    expect(row.payments[0]!.signatureVerifiedAt).toBeInstanceOf(Date);
    expect(row.enrollments).toHaveLength(1);
    expect(row.enrollments[0]).toMatchObject({ source: 'PURCHASE', status: 'ACTIVE' });
    expectStatus(
      await call(agents.alice!, 'post', `/learn/lessons/${course.lessonId}/playback`),
      200,
    );
    expect(mailbox.to(emails.alice!).map((m) => m.subject)).toEqual([
      expect.stringContaining('is confirmed') as string,
    ]);
    const status = await agents.alice!.get(`${API}/checkout/orders/${order.orderId}`);
    expect((expectStatus(status, 200).body as { data: CheckoutOrder }).data).toMatchObject({
      status: 'PAID',
      enrolled: true,
      courseId: course.courseId,
    });
  });

  it('rejects an invalid signature and records nothing', async () => {
    const course = await paidCourse();
    const order = await placeOrder('alice', course.courseId);
    const { payment } = gateway.simulatePayment(gatewayOrderIdOf(order));
    const forged = checkoutSignature('not-the-secret', gatewayOrderIdOf(order), payment.id);
    expectError(await verify('alice', order, payment, forged), 400, 'PAYMENT_VERIFICATION_FAILED');
    expectError(
      await verify('alice', order, payment, 'a'.repeat(64)),
      400,
      'PAYMENT_VERIFICATION_FAILED',
    );
    const row = await orderRow(order.orderId);
    expect(row.status).toBe('PENDING');
    expect(row.payments).toHaveLength(0);
    expect(row.enrollments).toHaveLength(0);
  });

  it('rejects a fetched payment whose amount, currency or order does not match', async () => {
    const course = await paidCourse();
    const order = await placeOrder('alice', course.courseId);
    const gatewayOrderId = gatewayOrderIdOf(order);
    const sign = (paymentId: string) =>
      checkoutSignature(MOCK_RAZORPAY_KEY_SECRET, gatewayOrderId, paymentId);

    // Price tampering: a ₹1 payment on the right order, correctly signed.
    const cheap = gateway.simulatePayment(gatewayOrderId, { amountPaise: 100 }).payment;
    expectError(
      await verify('alice', order, cheap, sign(cheap.id)),
      400,
      'PAYMENT_VERIFICATION_FAILED',
    );
    const usd = gateway.simulatePayment(gatewayOrderId, { currency: 'USD' }).payment;
    expectError(
      await verify('alice', order, usd, sign(usd.id)),
      400,
      'PAYMENT_VERIFICATION_FAILED',
    );
    const other = await placeOrder('bob', (await paidCourse()).courseId);
    const elsewhere = gateway.simulatePayment(gatewayOrderIdOf(other)).payment;
    expectError(
      await verify('alice', order, elsewhere, sign(elsewhere.id)),
      400,
      'PAYMENT_VERIFICATION_FAILED',
    );
    // The checkout's order id must be ours too.
    const res = await call(agents.alice!, 'post', '/checkout/verify', {
      orderId: order.orderId,
      razorpay_order_id: gatewayOrderIdOf(other),
      razorpay_payment_id: elsewhere.id,
      razorpay_signature: checkoutSignature(
        MOCK_RAZORPAY_KEY_SECRET,
        gatewayOrderIdOf(other),
        elsewhere.id,
      ),
    });
    expectError(res, 400, 'PAYMENT_VERIFICATION_FAILED');
    const row = await orderRow(order.orderId);
    expect(row.status).toBe('PENDING');
    expect(row.payments).toHaveLength(0);
  });

  it('records a failed payment, fails the order and emails the student', async () => {
    mailbox.clear();
    const course = await paidCourse();
    const order = await placeOrder('bob', course.courseId);
    const { payment, signature } = gateway.simulatePayment(gatewayOrderIdOf(order), {
      status: 'failed',
      errorCode: 'BAD_REQUEST_ERROR',
      errorDescription: 'Payment declined by bank',
    });
    const res = expectStatus(await verify('bob', order, payment, signature), 200);
    expect(res.body.data).toEqual({ orderStatus: 'FAILED' });
    const row = await orderRow(order.orderId);
    expect(row.payments[0]).toMatchObject({
      status: 'FAILED',
      errorDescription: 'Payment declined by bank',
    });
    expect(row.enrollments).toHaveLength(0);
    expect(mailbox.to(emails.bob!).map((m) => m.subject)).toEqual([
      expect.stringContaining('did not go through') as string,
    ]);
    const status = await agents.bob!.get(`${API}/checkout/orders/${order.orderId}`);
    expect((status.body as { data: CheckoutOrder }).data.lastPaymentError).toBe(
      'Payment declined by bank',
    );
  });

  it('keeps other students’ orders private (404)', async () => {
    const course = await paidCourse();
    const order = await placeOrder('alice', course.courseId);
    expectError(await agents.bob!.get(`${API}/checkout/orders/${order.orderId}`), 404, 'NOT_FOUND');
    const { payment, signature } = gateway.simulatePayment(gatewayOrderIdOf(order));
    expectError(await verify('bob', order, payment, signature), 404, 'NOT_FOUND');
    expectError(
      await call(agents.bob!, 'post', `/checkout/orders/${order.orderId}/failure`, {}),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call(agents.bob!, 'post', '/checkout/mock-pay', {
        orderId: order.orderId,
        outcome: 'success',
      }),
      404,
      'NOT_FOUND',
    );
    expect((await orderRow(order.orderId)).status).toBe('PENDING');
  });

  it('records client failure reports without changing the order', async () => {
    const course = await paidCourse();
    const order = await placeOrder('alice', course.courseId);
    expectStatus(
      await call(agents.alice!, 'post', `/checkout/orders/${order.orderId}/failure`, {
        code: 'BAD_REQUEST_ERROR',
        description: 'Cancelled by user',
      }),
      204,
    );
    expect((await orderRow(order.orderId)).status).toBe('PENDING');
  });

  it('completes a purchase through the development mock-pay route', async () => {
    const course = await paidCourse();
    const order = await placeOrder('dave', course.courseId);
    const res = await call(agents.dave!, 'post', '/checkout/mock-pay', {
      orderId: order.orderId,
      outcome: 'success',
    });
    const { verify: fields } = (expectStatus(res, 200).body as { data: MockPayResponse }).data;
    expect(fields).not.toBeNull();
    const verified = await call(agents.dave!, 'post', '/checkout/verify', fields!);
    expect(expectStatus(verified, 200).body.data).toEqual({ orderStatus: 'PAID' });
  });
});

describe('POST /webhooks/razorpay', () => {
  it('rejects a bad signature with 400 and records nothing', async () => {
    const course = await paidCourse();
    const order = await placeOrder('alice', course.courseId);
    const { payment } = gateway.simulatePayment(gatewayOrderIdOf(order));
    const eventId = `evt_bad_${randomUUID().slice(0, 8)}`;
    const res = await sendWebhook(
      'payment.captured',
      { payment },
      { eventId, signature: 'f'.repeat(64) },
    );
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(await prisma.webhookEvent.count({ where: { eventId } })).toBe(0);
    expect((await orderRow(order.orderId)).status).toBe('PENDING');
  });

  it('processes a duplicate delivery once', async () => {
    const course = await paidCourse();
    const order = await placeOrder('alice', course.courseId);
    const { payment } = gateway.simulatePayment(gatewayOrderIdOf(order));
    const eventId = `evt_dup_${randomUUID().slice(0, 8)}`;
    expectStatus(await sendWebhook('payment.captured', { payment }, { eventId }), 200);
    expectStatus(await sendWebhook('payment.captured', { payment }, { eventId }), 200);
    const events = await prisma.webhookEvent.findMany({ where: { provider: 'RAZORPAY', eventId } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ status: 'PROCESSED', attempts: 1 });
    const row = await orderRow(order.orderId);
    expect(row.status).toBe('PAID');
    expect(row.payments[0]!.webhookConfirmedAt).toBeInstanceOf(Date);
    expect(row.enrollments).toHaveLength(1);
  });

  it('processes again a delivery that never finished, not one still in progress', async () => {
    const course = await paidCourse();
    const order = await placeOrder('alice', course.courseId);
    const { payment } = gateway.simulatePayment(gatewayOrderIdOf(order));
    // A row left RECEIVED by an earlier delivery, as if the process had stopped mid-way.
    const recorded = (eventId: string, minutesAgo: number) =>
      prisma.webhookEvent.create({
        data: {
          provider: 'RAZORPAY',
          eventId,
          eventType: 'payment.captured',
          payload: {},
          receivedAt: new Date(Date.now() - minutesAgo * 60_000),
        },
      });

    // Recorded a moment ago: the first delivery is probably still being processed.
    const busyId = `evt_busy_${randomUUID().slice(0, 8)}`;
    await recorded(busyId, 0);
    expectStatus(await sendWebhook('payment.captured', { payment }, { eventId: busyId }), 200);
    expect((await orderRow(order.orderId)).status).toBe('PENDING');

    // Recorded ten minutes ago and never finished: the retry does the work.
    const stuckId = `evt_stuck_${randomUUID().slice(0, 8)}`;
    await recorded(stuckId, 10);
    expectStatus(await sendWebhook('payment.captured', { payment }, { eventId: stuckId }), 200);
    const event = await prisma.webhookEvent.findFirstOrThrow({
      where: { provider: 'RAZORPAY', eventId: stuckId },
    });
    expect(event).toMatchObject({ status: 'PROCESSED', attempts: 1 });
    const row = await orderRow(order.orderId);
    expect(row.status).toBe('PAID');
    expect(row.enrollments).toHaveLength(1);
  });

  it('records and ignores events for unknown orders', async () => {
    const stray: GatewayPayment = {
      id: `pay_stray${randomUUID().slice(0, 8)}`,
      orderId: 'order_unknown123',
      amountPaise: PRICE,
      currency: 'INR',
      status: 'captured',
      captured: true,
      amountRefundedPaise: 0,
      method: 'card',
      errorCode: null,
      errorDescription: null,
    };
    const eventId = `evt_stray_${randomUUID().slice(0, 8)}`;
    expectStatus(await sendWebhook('payment.captured', { payment: stray }, { eventId }), 200);
    const event = await prisma.webhookEvent.findFirstOrThrow({ where: { eventId } });
    expect(event.status).toBe('IGNORED');
    expect(await prisma.payment.count({ where: { gatewayPaymentId: stray.id } })).toBe(0);
  });

  it('converges whether the webhook or verify arrives first', async () => {
    const run = async (webhookFirst: boolean) => {
      const course = await paidCourse();
      const order = await placeOrder('carol', course.courseId);
      const { payment, signature } = gateway.simulatePayment(gatewayOrderIdOf(order));
      if (webhookFirst) {
        expectStatus(await sendWebhook('payment.captured', { payment }), 200);
        expectStatus(await verify('carol', order, payment, signature), 200);
      } else {
        expectStatus(await verify('carol', order, payment, signature), 200);
        expectStatus(await sendWebhook('order.paid', { payment }), 200);
      }
      const row = await orderRow(order.orderId);
      return {
        order: row.status,
        payments: row.payments.map((p) => ({
          status: p.status,
          verified: p.signatureVerifiedAt !== null,
          webhook: p.webhookConfirmedAt !== null,
        })),
        enrollments: row.enrollments.map((e) => e.status),
      };
    };
    const webhookFirst = await run(true);
    const verifyFirst = await run(false);
    expect(webhookFirst).toEqual(verifyFirst);
    expect(webhookFirst).toEqual({
      order: 'PAID',
      payments: [{ status: 'PAID', verified: true, webhook: true }],
      enrollments: ['ACTIVE'],
    });
  });

  it('creates exactly one enrollment when verify and webhooks race', async () => {
    const course = await paidCourse();
    const order = await placeOrder('dave', course.courseId);
    const { payment, signature } = gateway.simulatePayment(gatewayOrderIdOf(order));
    const results = await Promise.all([
      verify('dave', order, payment, signature),
      sendWebhook('payment.captured', { payment }),
      sendWebhook('order.paid', { payment }),
      verify('dave', order, payment, signature),
    ]);
    for (const res of results) expectStatus(res, 200);
    const row = await orderRow(order.orderId);
    expect(row.status).toBe('PAID');
    expect(row.payments).toHaveLength(1);
    expect(row.enrollments).toHaveLength(1);
  });

  it('never downgrades a PAID order on a later payment.failed', async () => {
    const { order, payment } = await paidOrder('alice');
    expectStatus(
      await sendWebhook('payment.failed', { payment: { ...payment, status: 'failed' } }),
      200,
    );
    // A different, failed attempt on the same order.
    const failed = gateway.simulatePayment(gatewayOrderIdOf(order), { status: 'failed' }).payment;
    expectStatus(await sendWebhook('payment.failed', { payment: failed }), 200);
    const row = await orderRow(order.orderId);
    expect(row.status).toBe('PAID');
    expect(row.payments.find((p) => p.gatewayPaymentId === payment.id)?.status).toBe('PAID');
    expect(row.payments.find((p) => p.gatewayPaymentId === failed.id)?.status).toBe('FAILED');
    expect(row.enrollments.map((e) => e.status)).toEqual(['ACTIVE']);
  });

  it('moves authorized → captured', async () => {
    const course = await paidCourse();
    const order = await placeOrder('bob', course.courseId);
    const { payment } = gateway.simulatePayment(gatewayOrderIdOf(order), { status: 'authorized' });
    expectStatus(await sendWebhook('payment.authorized', { payment }), 200);
    let row = await orderRow(order.orderId);
    expect(row.status).toBe('PENDING');
    expect(row.payments[0]!.status).toBe('AUTHORIZED');
    expect(row.enrollments).toHaveLength(0);
    expectStatus(
      await sendWebhook('payment.captured', { payment: { ...payment, status: 'captured' } }),
      200,
    );
    row = await orderRow(order.orderId);
    expect(row.status).toBe('PAID');
    expect(row.payments[0]!.status).toBe('PAID');
    expect(row.enrollments).toHaveLength(1);
  });

  it('keeps a late second payment for a course the student has, and flags it', async () => {
    const course = await paidCourse();
    const abandoned = await placeOrder('erin', course.courseId);
    // A new checkout for the same course cancels the first order; the new one gets paid.
    const order = await placeOrder('erin', course.courseId);
    expect((await orderRow(abandoned.orderId)).status).toBe('CANCELLED');
    const paid = gateway.simulatePayment(gatewayOrderIdOf(order));
    expectStatus(await verify('erin', order, paid.payment, paid.signature), 200);

    // The first attempt is captured after all (e.g. a UPI payment that looked failed).
    const emails = async () => {
      const rows = await prisma.notification.groupBy({
        by: ['template'],
        where: { userId: users.erin! },
        _count: { _all: true },
      });
      return Object.fromEntries(rows.map((r) => [r.template, r._count._all]));
    };
    const before = await emails();
    const late = gateway.simulatePayment(gatewayOrderIdOf(abandoned)).payment;
    expectStatus(await sendWebhook('payment.captured', { payment: late }), 200);

    const row = await orderRow(abandoned.orderId);
    expect(row.status).toBe('PAID');
    expect(row.payments.map((p) => p.status)).toEqual(['PAID']);
    expect(row.enrollments).toHaveLength(0);
    // Not "the course is in your dashboard": the money is in, the access is not.
    const after = await emails();
    expect(after['payment.purchase-success'] ?? 0).toBe(before['payment.purchase-success'] ?? 0);
    expect(after['payment.received-no-access'] ?? 0).toBe(
      (before['payment.received-no-access'] ?? 0) + 1,
    );
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'payment.paid_without_enrollment', entityId: abandoned.orderId },
    });
    expect(audit?.metadata).toEqual({ courseId: course.courseId, code: 'ALREADY_ENROLLED' });
    const res = expectStatus(await call(agents.admin!, 'get', '/admin/overview'), 200);
    const { paidWithoutEnrollment } = (res.body as { data: AdminOverview }).data;
    expect(paidWithoutEnrollment.orders.map((o) => o.id)).toContain(abandoned.orderId);
    expect(paidWithoutEnrollment.orders.map((o) => o.id)).not.toContain(order.orderId);
  });
});

describe('coupons at checkout', () => {
  it('quotes valid coupons and explains invalid ones', async () => {
    const course = await paidCourse();
    const other = await paidCourse();
    const capped = await newCoupon({ percentOff: 50, maxDiscountPaise: 10_000 });
    const quote = await call(agents.alice!, 'post', '/checkout/quote', {
      courseId: course.courseId,
      couponCode: capped.code.toLowerCase(),
    });
    expect((expectStatus(quote, 200).body as { data: CheckoutQuote }).data).toMatchObject({
      subtotalPaise: PRICE,
      discountPaise: 10_000,
      totalPaise: PRICE - 10_000,
      couponApplied: { code: capped.code, type: 'PERCENT', percentOff: 50 },
    });

    const day = 86_400_000;
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ expiresAt: new Date(Date.now() - day).toISOString(), startsAt: null }, /expired/],
      [{ startsAt: new Date(Date.now() + day).toISOString() }, /not valid yet/],
      [{ isActive: false }, /not active/],
      [{ minOrderPaise: PRICE + 1 }, /minimum/],
      [{ appliesToAllCourses: false, courseIds: [other.courseId] }, /does not apply/],
    ];
    for (const [body, message] of cases) {
      const coupon = await newCoupon(body);
      const res = await call(agents.alice!, 'post', '/checkout/quote', {
        courseId: course.courseId,
        couponCode: coupon.code,
      });
      expectError(res, 400, 'INVALID_COUPON');
      expect((res.body as { error: { message: string } }).error.message).toMatch(message);
    }
    expectError(
      await call(agents.alice!, 'post', '/checkout/quote', {
        courseId: course.courseId,
        couponCode: 'NO-SUCH-CODE',
      }),
      400,
      'INVALID_COUPON',
    );
    const scoped = await newCoupon({ appliesToAllCourses: false, courseIds: [course.courseId] });
    expectStatus(
      await call(agents.alice!, 'post', '/checkout/quote', {
        courseId: course.courseId,
        couponCode: scoped.code,
      }),
      200,
    );
  });

  it('reserves on order, confirms on payment and releases on failure', async () => {
    const coupon = await newCoupon({ type: 'FIXED', percentOff: null, amountOffPaise: 9_900 });
    const course = await paidCourse();
    const order = await placeOrder('bob', course.courseId, coupon.code);
    expect(order).toMatchObject({ discountPaise: 9_900, totalPaise: PRICE - 9_900 });
    expect((await orderRow(order.orderId)).redemption?.status).toBe('RESERVED');
    const failed = gateway.simulatePayment(gatewayOrderIdOf(order), { status: 'failed' });
    expectStatus(await verify('bob', order, failed.payment, failed.signature), 200);
    expect((await orderRow(order.orderId)).redemption?.status).toBe('RELEASED');

    const again = await placeOrder('bob', course.courseId, coupon.code);
    const paid = gateway.simulatePayment(gatewayOrderIdOf(again));
    expectStatus(await verify('bob', again, paid.payment, paid.signature), 200);
    expect((await orderRow(again.orderId)).redemption?.status).toBe('CONFIRMED');
    const row = await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } });
    expect(row.redeemedCount).toBe(1);
  });

  it('lets only one of many parallel orders use a single-use coupon', async () => {
    const coupon = await newCoupon({ maxRedemptions: 1, perUserLimit: 1 });
    const course = await paidCourse();
    const results = await Promise.all(
      racers.map((who) => createOrder(who, course.courseId, coupon.code)),
    );
    const statuses = results.map((res) => res.status).sort();
    expect(statuses).toEqual([201, 400, 400, 400, 400]);
    for (const res of results.filter((r) => r.status === 400)) {
      expect(res.body.error.code).toBe('INVALID_COUPON');
    }
    expect(
      await prisma.couponRedemption.count({
        where: { couponId: coupon.id, status: { in: ['RESERVED', 'CONFIRMED'] } },
      }),
    ).toBe(1);
  });

  it('enforces the per-student limit but frees a reservation of an abandoned order', async () => {
    const coupon = await newCoupon({ perUserLimit: 1 });
    const first = await paidCourse();
    const second = await paidCourse();
    const abandoned = await placeOrder('carol', first.courseId, coupon.code);
    // Re-checking out the same course cancels the abandoned order and reuses the coupon.
    const retry = await placeOrder('carol', first.courseId, coupon.code);
    expect((await orderRow(abandoned.orderId)).redemption?.status).toBe('RELEASED');
    expect(retry.discountPaise).toBeGreaterThan(0);
    expectError(await createOrder('carol', second.courseId, coupon.code), 400, 'INVALID_COUPON');
  });

  it('makes a 100 % coupon order PAID without the gateway and enrolls', async () => {
    const coupon = await newCoupon({ percentOff: 100 });
    const course = await paidCourse();
    const before = gateway.calls.createOrder ?? 0;
    const order = await placeOrder('erin', course.courseId, coupon.code);
    expect(order).toMatchObject({ status: 'PAID', totalPaise: 0, razorpay: null });
    expect(gateway.calls.createOrder ?? 0).toBe(before);
    const row = await orderRow(order.orderId);
    expect(row).toMatchObject({ status: 'PAID', totalPaise: 0, gatewayOrderId: null });
    expect(row.payments).toHaveLength(0);
    expect(row.redemption?.status).toBe('CONFIRMED');
    expect(row.enrollments.map((e) => [e.source, e.status])).toEqual([['PURCHASE', 'ACTIVE']]);
    expectStatus(
      await call(agents.erin!, 'post', `/learn/lessons/${course.lessonId}/playback`),
      200,
    );
  });
});

describe('refunds', () => {
  async function refund(paymentId: string, body: Record<string, unknown>) {
    return call(agents.admin!, 'post', `/admin/payments/${paymentId}/refunds`, {
      reason: 'Customer request',
      idempotencyKey: `key-${randomUUID()}`,
      ...body,
    });
  }

  it('refunds in full, finalises on the webhook and revokes the enrollment', async () => {
    gateway.refundMode = 'pending';
    const { course, order, paymentRow } = await paidOrder('alice');
    // The student had completed the course: its certificate goes with the enrollment.
    const certificate = await prisma.certificate.create({
      data: {
        certificateNumber: newCertificateNumber(),
        userId: users.alice!,
        courseId: course.courseId,
        activeKey: `${users.alice!}:${course.courseId}`,
      },
    });
    const res = await refund(paymentRow.id, { amountPaise: PRICE });
    const data = (expectStatus(res, 201).body as { data: CreateRefundResponse }).data;
    expect(data.refund).toMatchObject({ status: 'PENDING', revokeEnrollment: true });
    expect(data.payment).toMatchObject({ status: 'REFUND_PENDING', refundablePaise: 0 });
    // A second refund while one is in flight is refused.
    expectError(await refund(paymentRow.id, { amountPaise: 100 }), 409, 'ILLEGAL_STATE');

    const gatewayRefund = gateway.refunds.get(data.refund.gatewayRefundId!)!;
    gateway.updateRefund(gatewayRefund.id, { status: 'processed' });
    expectStatus(
      await sendWebhook('refund.processed', {
        refund: { ...gatewayRefund, status: 'processed' },
        payment: gateway.payments.get(paymentRow.gatewayPaymentId)!,
      }),
      200,
    );
    const row = await orderRow(order.orderId);
    expect(row.status).toBe('REFUNDED');
    expect(row.payments[0]).toMatchObject({ status: 'REFUNDED', amountRefundedPaise: PRICE });
    expect(row.enrollments.map((e) => e.status)).toEqual(['REVOKED']);
    expect(
      await prisma.certificate.findUniqueOrThrow({ where: { id: certificate.id } }),
    ).toMatchObject({
      activeKey: null,
      revokedById: null,
      revokedReason: 'Revoked with the enrollment: the course purchase was refunded',
    });
    expect(
      await prisma.auditLog.findFirst({
        where: { action: 'certificate.revoke', entityId: certificate.id },
      }),
    ).toMatchObject({ actorUserId: users.admin });
    const refundRow = await prisma.refund.findUniqueOrThrow({ where: { id: data.refund.id } });
    expect(refundRow.status).toBe('PROCESSED');
    expect(
      await prisma.auditLog.count({
        where: { entityId: data.refund.id, action: 'refund.request' },
      }),
    ).toBe(1);
  });

  it('refunds partially (keeping access), rejects over-refunds and repeated keys', async () => {
    gateway.refundMode = 'processed';
    try {
      const { order, paymentRow } = await paidOrder('bob');
      const key = `key-${randomUUID()}`;
      const first = await refund(paymentRow.id, { amountPaise: 10_000, idempotencyKey: key });
      expect((expectStatus(first, 201).body as { data: CreateRefundResponse }).data).toMatchObject({
        refund: { status: 'PROCESSED', revokeEnrollment: false },
        payment: { status: 'PARTIALLY_REFUNDED', refundablePaise: PRICE - 10_000 },
      });
      expectError(
        await refund(paymentRow.id, { amountPaise: 10_000, idempotencyKey: key }),
        409,
        'CONFLICT',
      );
      const over = await refund(paymentRow.id, { amountPaise: PRICE - 10_000 + 1 });
      expectError(over, 400, 'VALIDATION_ERROR');
      expect(over.body.error.details[0].path).toBe('amountPaise');
      const row = await orderRow(order.orderId);
      expect(row.status).toBe('PARTIALLY_REFUNDED');
      expect(row.enrollments.map((e) => e.status)).toEqual(['ACTIVE']);
      expect(await prisma.refund.count({ where: { paymentId: paymentRow.id } })).toBe(1);
    } finally {
      gateway.refundMode = 'pending';
    }
  });

  it('settles a failed refund back to PAID', async () => {
    const { order, paymentRow } = await paidOrder('carol');
    const res = await refund(paymentRow.id, { amountPaise: 5_000 });
    const { refund: created } = (expectStatus(res, 201).body as { data: CreateRefundResponse })
      .data;
    const gatewayRefund = gateway.updateRefund(created.gatewayRefundId!, { status: 'failed' });
    expectStatus(await sendWebhook('refund.failed', { refund: gatewayRefund }), 200);
    const row = await orderRow(order.orderId);
    expect(row.status).toBe('PAID');
    expect(row.payments[0]).toMatchObject({ status: 'PAID', amountRefundedPaise: 0 });
    expect((await prisma.refund.findUniqueOrThrow({ where: { id: created.id } })).status).toBe(
      'FAILED',
    );
  });

  it('refuses refunds of unpaid payments and when the gateway refuses', async () => {
    const course = await paidCourse();
    const order = await placeOrder('dave', course.courseId);
    const failed = gateway.simulatePayment(gatewayOrderIdOf(order), { status: 'failed' });
    expectStatus(await verify('dave', order, failed.payment, failed.signature), 200);
    const failedRow = await prisma.payment.findUniqueOrThrow({
      where: { gatewayPaymentId: failed.payment.id },
    });
    expectError(await refund(failedRow.id, { amountPaise: 100 }), 409, 'ILLEGAL_STATE');

    const { paymentRow } = await paidOrder('dave');
    gateway.refundMode = 'reject';
    try {
      expectError(await refund(paymentRow.id, { amountPaise: 100 }), 409, 'ILLEGAL_STATE');
    } finally {
      gateway.refundMode = 'pending';
    }
    const after = await prisma.payment.findUniqueOrThrow({ where: { id: paymentRow.id } });
    expect(after.status).toBe('PAID');
  });
});

describe('admin orders, payments and coupons', () => {
  it('lists, filters and details orders and payments', async () => {
    const { order, paymentRow } = await paidOrder('erin');
    const list = await agents.admin!.get(`${API}/admin/orders`).query({ q: order.orderNumber });
    const body = expectStatus(list, 200).body as AdminOrderListResponse;
    expect(body.data.map((o) => o.id)).toEqual([order.orderId]);
    expect(body.data[0]).toMatchObject({ status: 'PAID', user: { email: emails.erin } });
    const byPayment = await agents.admin!.get(`${API}/admin/orders`).query({
      q: paymentRow.gatewayPaymentId,
      status: 'PAID',
    });
    expect((byPayment.body as AdminOrderListResponse).data.map((o) => o.id)).toEqual([
      order.orderId,
    ]);
    const detail = await agents.admin!.get(`${API}/admin/orders/${order.orderId}`);
    const data = (expectStatus(detail, 200).body as { data: AdminOrderDetail }).data;
    expect(data.payments).toHaveLength(1);
    expect(data.enrollments).toHaveLength(1);
    expect(data.items[0]).toMatchObject({ finalPricePaise: PRICE });

    const failedList = await agents.admin!.get(`${API}/admin/payments`).query({
      status: 'FAILED',
      pageSize: 100,
    });
    const failed = expectStatus(failedList, 200).body as AdminPaymentListResponse;
    expect(failed.data.every((p) => p.status === 'FAILED')).toBe(true);
    expectError(await agents.alice!.get(`${API}/admin/orders`), 403, 'FORBIDDEN');
  });

  it('exports orders as formula-safe CSV', async () => {
    const { order } = await paidOrder('erin');
    const res = await agents.admin!.get(`${API}/admin/exports/orders.csv`).query({
      q: order.orderNumber,
    });
    expectStatus(res, 200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="orders-/);
    // trim() also drops the leading byte order mark.
    const lines = res.text.trim().split(CRLF);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('"Order number"');
    expect(lines[1]).toContain(`"${order.orderNumber}"`);
    expect(lines[1]).toContain(`"'=HYPERLINK(""http://evil.example"",""x"")"`);
    expect(lines[1]).toContain('"499.00"');
  });

  it('manages coupons', async () => {
    const coupon = await newCoupon({ percentOff: 15 });
    expect(coupon).toMatchObject({ type: 'PERCENT', percentOff: 15, isActive: true });
    const dup = await call(agents.admin!, 'post', '/admin/coupons', {
      code: coupon.code.toLowerCase(),
      type: 'FIXED',
      amountOffPaise: 100,
    });
    expectError(dup, 409, 'CONFLICT');
    expectError(
      await call(agents.admin!, 'patch', `/admin/coupons/${coupon.id}`, { amountOffPaise: 100 }),
      400,
      'VALIDATION_ERROR',
    );
    const patched = await call(agents.admin!, 'patch', `/admin/coupons/${coupon.id}`, {
      isActive: false,
      maxRedemptions: 5,
    });
    expect((expectStatus(patched, 200).body as { data: AdminCoupon }).data).toMatchObject({
      isActive: false,
      maxRedemptions: 5,
    });
    const list = await agents.admin!.get(`${API}/admin/coupons`).query({ q: coupon.code });
    expect((expectStatus(list, 200).body as AdminCouponListResponse).data.map((c) => c.id)).toEqual(
      [coupon.id],
    );

    // A used coupon cannot be deleted or renamed; an unused one can be deleted.
    const used = await newCoupon({ percentOff: 5 });
    await placeOrder('alice', (await paidCourse()).courseId, used.code);
    expectError(
      await call(agents.admin!, 'delete', `/admin/coupons/${used.id}`),
      409,
      'HAS_FINANCIAL_HISTORY',
    );
    expectError(
      await call(agents.admin!, 'patch', `/admin/coupons/${used.id}`, { code: `R${runTag}X` }),
      409,
      'ILLEGAL_STATE',
    );
    expectStatus(await call(agents.admin!, 'delete', `/admin/coupons/${coupon.id}`), 204);
    expectError(await agents.admin!.get(`${API}/admin/coupons/${coupon.id}`), 404, 'NOT_FOUND');
  });
});

describe('payment jobs', () => {
  it('reconcile applies a payment whose browser callback and webhook were lost', async () => {
    const course = await paidCourse();
    const order = await placeOrder('carol', course.courseId);
    gateway.simulatePayment(gatewayOrderIdOf(order));
    // Too recent: left for the verify call.
    await paymentService.reconcile();
    expect((await orderRow(order.orderId)).status).toBe('PENDING');
    await prisma.order.update({
      where: { id: order.orderId },
      data: { createdAt: new Date(Date.now() - 20 * 60_000) },
    });
    const result = await paymentService.reconcile();
    expect(result.checked).toBeGreaterThan(0);
    const row = await orderRow(order.orderId);
    expect(row.status).toBe('PAID');
    expect(row.enrollments).toHaveLength(1);
  });

  it('reconcile fails an authorization the gateway refunded without capturing it', async () => {
    const course = await paidCourse();
    const order = await placeOrder('bob', course.courseId);
    const { payment } = gateway.simulatePayment(gatewayOrderIdOf(order), { status: 'authorized' });
    expectStatus(await sendWebhook('payment.authorized', { payment }), 200);
    // Never captured: Razorpay releases the authorization itself; `captured` stays false.
    gateway.updatePayment(payment.id, {
      status: 'refunded',
      amountRefundedPaise: payment.amountPaise,
    });
    await paymentService.reconcile();
    const row = await orderRow(order.orderId);
    expect(row.payments.map((p) => p.status)).toEqual(['FAILED']);
    expect(row.status).toBe('FAILED');
    expect(row.enrollments).toHaveLength(0);

    // A payment that was captured and then refunded in full is still a paid order.
    const { order: paid, payment: captured } = await paidOrder('carol');
    gateway.updatePayment(captured.id, {
      status: 'refunded',
      amountRefundedPaise: captured.amountPaise,
    });
    expectStatus(
      await sendWebhook('payment.captured', { payment: { ...captured, status: 'refunded' } }),
      200,
    );
    expect((await orderRow(paid.orderId)).status).toBe('PAID');
  });

  it('reconcile delivers a late capture on a failed order whose webhook was lost', async () => {
    // First in reconcile's queue (oldest updatedAt), however many closed orders earlier runs
    // left in lms_test.
    const age = async (orderId: string, createdAt: Date) => {
      const longAgo = new Date('2000-01-01T00:00:00Z');
      await prisma.$executeRaw`
        UPDATE orders SET createdAt = ${createdAt}, updatedAt = ${longAgo} WHERE id = ${orderId}`;
    };
    const failAttempt = async (orderId: string, gatewayOrderId: string) => {
      const { payment } = gateway.simulatePayment(gatewayOrderId, { status: 'failed' });
      expectStatus(await sendWebhook('payment.failed', { payment }), 200);
      expect((await orderRow(orderId)).status).toBe('FAILED');
      return payment;
    };

    const order = await placeOrder('dave', (await paidCourse()).courseId);
    const payment = await failAttempt(order.orderId, gatewayOrderIdOf(order));
    // The bank confirms later and Razorpay captures it; the webhook never arrives.
    gateway.updatePayment(payment.id, { status: 'captured' });
    await age(order.orderId, new Date(Date.now() - 20 * 60_000));

    // The same on an order older than the 3-day window is left alone.
    const old = await placeOrder('dave', (await paidCourse()).courseId);
    const oldPayment = await failAttempt(old.orderId, gatewayOrderIdOf(old));
    gateway.updatePayment(oldPayment.id, { status: 'captured' });
    await age(old.orderId, new Date(Date.now() - 4 * 86_400_000));

    await paymentService.reconcile();
    const row = await orderRow(order.orderId);
    expect(row.status).toBe('PAID');
    expect(row.payments.map((p) => p.status)).toEqual(['PAID']);
    expect(row.enrollments).toHaveLength(1);
    expect((await orderRow(old.orderId)).status).toBe('FAILED');
  });

  it('reconcile finishes refunds that are still pending', async () => {
    const { paymentRow } = await paidOrder('dave');
    const res = await call(agents.admin!, 'post', `/admin/payments/${paymentRow.id}/refunds`, {
      amountPaise: PRICE,
      reason: 'Duplicate purchase',
      idempotencyKey: `key-${randomUUID()}`,
    });
    const { refund } = (expectStatus(res, 201).body as { data: CreateRefundResponse }).data;
    gateway.updateRefund(refund.gatewayRefundId!, { status: 'processed' });
    await paymentService.reconcile();
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentRow.id } });
    expect(payment.status).toBe('REFUNDED');
  });

  it('cleanup cancels stale unpaid orders and releases their coupon', async () => {
    const coupon = await newCoupon({ percentOff: 20 });
    const course = await paidCourse();
    const order = await placeOrder('erin', course.courseId, coupon.code);
    await prisma.order.update({
      where: { id: order.orderId },
      data: { createdAt: new Date(Date.now() - 3 * 60 * 60_000) },
    });
    const result = await paymentService.cancelStaleOrders();
    expect(result.cancelled).toBeGreaterThanOrEqual(1);
    const row = await orderRow(order.orderId);
    expect(row.status).toBe('CANCELLED');
    expect(row.redemption?.status).toBe('RELEASED');

    // A stale order that was actually paid is completed, not cancelled.
    const paidLate = await placeOrder('erin', (await paidCourse()).courseId);
    gateway.simulatePayment(gatewayOrderIdOf(paidLate));
    await prisma.order.update({
      where: { id: paidLate.orderId },
      data: { createdAt: new Date(Date.now() - 3 * 60 * 60_000) },
    });
    await paymentService.cancelStaleOrders();
    expect((await orderRow(paidLate.orderId)).status).toBe('PAID');
  });

  it('cleanup deletes expired one-time tokens', async () => {
    const old = new Date(Date.now() - 3 * 86_400_000);
    const token = await prisma.passwordResetToken.create({
      data: {
        userId: users.alice!,
        tokenHash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
        expiresAt: old,
      },
    });
    const result = await deleteExpiredAuthRecords(prisma);
    expect(result.tokens).toBeGreaterThanOrEqual(1);
    expect(await prisma.passwordResetToken.findUnique({ where: { id: token.id } })).toBeNull();
  });
});
