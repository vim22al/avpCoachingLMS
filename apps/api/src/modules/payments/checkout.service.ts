import { randomInt } from 'node:crypto';
import type { Logger } from 'pino';
import {
  MIN_GATEWAY_AMOUNT_PAISE,
  type CheckoutOrder,
  type CheckoutQuote,
  type ClientPaymentFailure,
  type CreateOrderResponse,
  type MockPayRequest,
  type MockPayResponse,
  type VerifyPaymentRequest,
  type VerifyPaymentResponse,
} from '@avp/shared';
import type { Env } from '../../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { lockUserRow, runTransaction } from '../../lib/transaction.js';
import { MockPaymentGateway } from '../../providers/payment/mock-payment-gateway.js';
import type { GatewayOrder, PaymentGateway } from '../../providers/payment/index.js';
import { AppError } from '../../utils/app-error.js';
import { recordAudit, type Db } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { notFound, toIso } from '../courses/course-helpers.js';
import {
  accessWindowProblem,
  effectivePricePaise,
  selfEnrollmentBlock,
} from '../enrollments/enrollment-rules.js';
import { enrollmentBlockError, latestEnrollment } from '../enrollments/enrollments.service.js';
import { evaluateCoupon, releaseRedemption, type CouponEvaluation } from './coupons.service.js';
import { priceOrder, type OrderPrice } from './payment-rules.js';
import { fulfilOrder, lockOrder, type PaymentService } from './payments.service.js';

// Student checkout (docs/API.md §6, ARCHITECTURE.md §6.1). The browser sends a course and an
// optional coupon code, never an amount: the price comes from the database and the coupon is
// evaluated here. Orders belong to their buyer; anyone else's order id answers 404.

type Tx = Prisma.TransactionClient;

export interface CheckoutServiceDeps {
  prisma: PrismaClient;
  gateway: PaymentGateway;
  payments: PaymentService;
  logger: Logger;
  env: Pick<Env, 'APP_NAME'>;
}

const orderNotFound = () => notFound('Order');
const verificationFailed = () =>
  new AppError(
    400,
    'PAYMENT_VERIFICATION_FAILED',
    'We could not verify this payment. If money was taken, it will be confirmed or returned automatically.',
  );

/** Unambiguous characters for order numbers (no 0/O, 1/I/L, U). */
const ORDER_NUMBER_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

/** `ORD-2026-7F3K9QX2`: human-friendly, not guessable or countable (≤ 40 chars for Razorpay). */
export function newOrderNumber(now: Date): string {
  let suffix = '';
  for (let i = 0; i < 8; i += 1) {
    suffix += ORDER_NUMBER_ALPHABET.charAt(randomInt(ORDER_NUMBER_ALPHABET.length));
  }
  return `ORD-${now.getUTCFullYear()}-${suffix}`;
}

interface PricedCheckout {
  course: { id: string; title: string; currency: string };
  price: OrderPrice;
  coupon: CouponEvaluation | null;
}

const checkoutOrderSelect = {
  id: true,
  orderNumber: true,
  userId: true,
  status: true,
  subtotalPaise: true,
  discountPaise: true,
  totalPaise: true,
  currency: true,
  createdAt: true,
  paidAt: true,
  gatewayOrderId: true,
  coupon: { select: { code: true } },
  items: {
    take: 1,
    select: { courseId: true, courseTitleSnapshot: true, course: { select: { slug: true } } },
  },
  enrollments: { where: { status: 'ACTIVE' }, select: { id: true }, take: 1 },
  payments: {
    where: { status: 'FAILED' },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { errorDescription: true, errorCode: true },
  },
} as const satisfies Prisma.OrderSelect;

type CheckoutOrderRow = Prisma.OrderGetPayload<{ select: typeof checkoutOrderSelect }>;

function toCheckoutOrder(row: CheckoutOrderRow): CheckoutOrder {
  const item = row.items[0];
  const failure = row.payments[0];
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    status: row.status,
    courseId: item?.courseId ?? null,
    courseTitle: item?.courseTitleSnapshot ?? null,
    courseSlug: item?.course.slug ?? null,
    subtotalPaise: row.subtotalPaise,
    discountPaise: row.discountPaise,
    totalPaise: row.totalPaise,
    currency: row.currency,
    couponCode: row.coupon?.code ?? null,
    createdAt: row.createdAt.toISOString(),
    paidAt: toIso(row.paidAt),
    enrolled: row.enrollments.length > 0,
    lastPaymentError: failure ? (failure.errorDescription ?? failure.errorCode) : null,
  };
}

export function createCheckoutService({
  prisma,
  gateway,
  payments,
  logger,
  env,
}: CheckoutServiceDeps) {
  /**
   * Loads the course, applies the self-service enrollment rules and prices it. With `lock`
   * (order creation) the coupon row is locked so its limits hold under concurrency.
   */
  async function priceCheckout(
    db: Db,
    userId: string,
    courseId: string,
    couponCode: string | undefined,
    now: Date,
    lock: boolean,
  ): Promise<PricedCheckout> {
    const course = await db.course.findUnique({
      where: { id: courseId },
      select: {
        id: true,
        title: true,
        status: true,
        currency: true,
        pricePaise: true,
        salePricePaise: true,
        allowRepurchase: true,
        accessPolicy: true,
        accessDays: true,
        accessEndsAt: true,
      },
    });
    // PUBLIC and UNLISTED courses can be bought; drafts and archived courses cannot.
    if (course?.status !== 'PUBLISHED') throw notFound('Course');
    const block = selfEnrollmentBlock(await latestEnrollment(db, userId, courseId), course, now);
    if (block) throw enrollmentBlockError(block);
    // A FIXED_DATE course stays published after its end date; selling it would take money for
    // an enrollment that is then refused.
    const windowProblem = accessWindowProblem(course, now);
    if (windowProblem) throw new AppError(409, 'ILLEGAL_STATE', windowProblem);
    const subtotal = effectivePricePaise(course);
    if (subtotal === 0) {
      throw new AppError(409, 'ILLEGAL_STATE', 'This course is free. Enroll for free instead.');
    }
    if (subtotal < MIN_GATEWAY_AMOUNT_PAISE) {
      throw new AppError(409, 'ILLEGAL_STATE', 'This course cannot be bought online.');
    }
    const coupon = couponCode
      ? await evaluateCoupon(db, {
          code: couponCode,
          userId,
          courseId,
          subtotalPaise: subtotal,
          now,
          lock,
        })
      : null;
    return {
      course: { id: course.id, title: course.title, currency: course.currency },
      price: priceOrder(subtotal, coupon?.discountPaise ?? 0),
      coupon,
    };
  }

  /**
   * Cancels the student's other unpaid orders for the course (giving their coupon back), so an
   * abandoned checkout never blocks a new one. An order with an authorized payment is in the
   * middle of being paid: the new checkout is refused instead.
   */
  async function cancelOtherPending(tx: Tx, userId: string, courseId: string): Promise<void> {
    const pending = await tx.order.findMany({
      where: { userId, status: 'PENDING', items: { some: { courseId } } },
      select: { id: true },
    });
    for (const { id } of pending) {
      const order = await lockOrder(tx, id);
      if (order?.status !== 'PENDING') continue;
      const live = await tx.payment.count({
        where: { orderId: id, status: { in: ['AUTHORIZED', 'PAID'] } },
      });
      if (live > 0) {
        throw new AppError(
          409,
          'CONFLICT',
          'A payment for this course is already being processed. Please wait a minute.',
        );
      }
      await tx.order.update({ where: { id }, data: { status: 'CANCELLED' } });
      await releaseRedemption(tx, id);
    }
  }

  async function ownOrder(auth: AuthContext, orderId: string) {
    const order = await prisma.order.findFirst({
      where: { id: orderId, userId: auth.user.id },
      select: checkoutOrderSelect,
    });
    if (!order) throw orderNotFound();
    return order;
  }

  async function cancelUnstartedOrder(orderId: string): Promise<void> {
    await runTransaction(prisma, async (tx) => {
      const order = await lockOrder(tx, orderId);
      if (order?.status !== 'PENDING') return;
      await tx.order.update({ where: { id: orderId }, data: { status: 'CANCELLED' } });
      await releaseRedemption(tx, orderId);
    });
  }

  return {
    /** POST /checkout/quote — the price with an optional coupon; nothing is reserved. */
    async quote(
      auth: AuthContext,
      input: { courseId: string; couponCode?: string | undefined },
    ): Promise<CheckoutQuote> {
      const priced = await priceCheckout(
        prisma,
        auth.user.id,
        input.courseId,
        input.couponCode,
        new Date(),
        false,
      );
      return {
        courseId: priced.course.id,
        courseTitle: priced.course.title,
        ...priced.price,
        currency: priced.course.currency,
        couponApplied: priced.coupon
          ? {
              code: priced.coupon.code,
              type: priced.coupon.type,
              percentOff: priced.coupon.percentOff,
              discountPaise: priced.price.discountPaise,
            }
          : null,
      };
    },

    /**
     * POST /checkout/orders. In one transaction (user row locked, then the coupon row): checks
     * the course and the student's access, prices it, reserves the coupon and creates the
     * PENDING order. A free result (100 % coupon) is paid and enrolled right away; otherwise a
     * gateway order is created and Checkout.js options are returned (key id only).
     */
    async createOrder(
      auth: AuthContext,
      input: { courseId: string; couponCode?: string | undefined },
      meta: RequestMeta,
    ): Promise<CreateOrderResponse> {
      const now = new Date();
      const userId = auth.user.id;
      const created = await runTransaction(prisma, async (tx) => {
        await lockUserRow(tx, userId);
        await cancelOtherPending(tx, userId, input.courseId);
        const priced = await priceCheckout(tx, userId, input.courseId, input.couponCode, now, true);
        const order = await tx.order.create({
          data: {
            orderNumber: newOrderNumber(now),
            userId,
            status: 'PENDING',
            subtotalPaise: priced.price.subtotalPaise,
            discountPaise: priced.price.discountPaise,
            totalPaise: priced.price.totalPaise,
            currency: priced.course.currency,
            couponId: priced.coupon?.couponId ?? null,
            items: {
              create: {
                courseId: priced.course.id,
                courseTitleSnapshot: priced.course.title.slice(0, 200),
                unitPricePaise: priced.price.subtotalPaise,
                discountPaise: priced.price.discountPaise,
                finalPricePaise: priced.price.totalPaise,
              },
            },
            ...(priced.coupon
              ? {
                  redemption: {
                    create: {
                      couponId: priced.coupon.couponId,
                      userId,
                      status: 'RESERVED',
                      discountPaise: priced.price.discountPaise,
                    },
                  },
                }
              : {}),
          },
          select: { id: true, orderNumber: true },
        });
        const free = priced.price.totalPaise === 0;
        if (free) {
          await fulfilOrder(
            tx,
            {
              id: order.id,
              userId,
              status: 'PENDING',
              items: [{ courseId: priced.course.id, courseTitleSnapshot: priced.course.title }],
            },
            now,
            logger,
          );
          if ((await tx.enrollment.count({ where: { orderId: order.id } })) === 0) {
            // Nothing was taken, so nothing needs to stand: undo the whole order.
            throw new AppError(409, 'ALREADY_ENROLLED', 'You are already enrolled in this course.');
          }
        }
        await recordAudit(tx, {
          actorUserId: userId,
          action: free ? 'order.create_free' : 'order.create',
          entityType: 'Order',
          entityId: order.id,
          metadata: {
            courseId: priced.course.id,
            totalPaise: priced.price.totalPaise,
            coupon: priced.coupon?.code ?? null,
          },
          meta,
        });
        return { ...order, priced };
      });

      const { priced } = created;
      const base = {
        orderId: created.id,
        orderNumber: created.orderNumber,
        subtotalPaise: priced.price.subtotalPaise,
        discountPaise: priced.price.discountPaise,
        totalPaise: priced.price.totalPaise,
        currency: priced.course.currency,
      };
      if (priced.price.totalPaise === 0) {
        await payments.sendOrderEmail(created.id, 'paid');
        return { ...base, status: 'PAID', razorpay: null };
      }

      let gatewayOrder: GatewayOrder;
      try {
        gatewayOrder = await gateway.createOrder({
          amountPaise: priced.price.totalPaise,
          currency: priced.course.currency,
          receipt: created.orderNumber,
          notes: { orderId: created.id, orderNumber: created.orderNumber },
        });
      } catch (err) {
        logger.error({ err, orderId: created.id }, 'Gateway order creation failed');
        await cancelUnstartedOrder(created.id);
        throw payments.gatewayUnavailable();
      }
      await prisma.order.update({
        where: { id: created.id },
        data: { gatewayOrderId: gatewayOrder.id },
      });
      return {
        ...base,
        status: 'PENDING',
        razorpay: {
          gateway: gateway.name,
          keyId: gateway.keyId,
          orderId: gatewayOrder.id,
          amount: gatewayOrder.amountPaise,
          currency: gatewayOrder.currency,
          name: env.APP_NAME,
          description: priced.course.title.slice(0, 255),
          prefill: { name: auth.user.name, email: auth.user.email },
          notes: { orderNumber: created.orderNumber },
        },
      };
    },

    /**
     * POST /checkout/verify — the Checkout.js success handler. The signature is checked against
     * the gateway order id *we* stored (constant-time), then the payment is fetched from the
     * gateway and must match the order's id, amount and currency before it is applied.
     */
    async verify(auth: AuthContext, input: VerifyPaymentRequest): Promise<VerifyPaymentResponse> {
      const order = await ownOrder(auth, input.orderId);
      const context = { orderId: order.id, gatewayPaymentId: input.razorpay_payment_id };
      if (!order.gatewayOrderId) {
        if (order.status === 'PAID') return { orderStatus: order.status };
        throw verificationFailed();
      }
      if (input.razorpay_order_id !== order.gatewayOrderId) {
        logger.warn(context, 'payment.verify_order_mismatch');
        throw verificationFailed();
      }
      if (
        !gateway.verifyCheckoutSignature(
          order.gatewayOrderId,
          input.razorpay_payment_id,
          input.razorpay_signature,
        )
      ) {
        logger.warn(context, 'payment.signature_invalid');
        throw verificationFailed();
      }
      const payment = await payments.fetchPayment(input.razorpay_payment_id);
      if (
        !payment ||
        payment.orderId !== order.gatewayOrderId ||
        payment.amountPaise !== order.totalPaise ||
        payment.currency !== order.currency
      ) {
        logger.error(
          { ...context, found: payment !== null, gatewayOrderId: payment?.orderId },
          'payment.verify_fetch_mismatch',
        );
        throw verificationFailed();
      }
      const result = await payments.applyGatewayState(order.id, payment, 'verify');
      return { orderStatus: result.orderStatus ?? order.status };
    },

    /** GET /checkout/orders/:orderId — owner only. */
    async getOrder(auth: AuthContext, orderId: string): Promise<CheckoutOrder> {
      return toCheckoutOrder(await ownOrder(auth, orderId));
    },

    /** POST /checkout/orders/:orderId/failure — recorded for support; changes nothing. */
    async reportFailure(
      auth: AuthContext,
      orderId: string,
      report: ClientPaymentFailure,
      meta: RequestMeta,
    ): Promise<void> {
      const order = await ownOrder(auth, orderId);
      await recordAudit(prisma, {
        actorUserId: auth.user.id,
        action: 'checkout.client_failure',
        entityType: 'Order',
        entityId: order.id,
        metadata: { ...report },
        meta,
      });
    },

    /**
     * POST /checkout/mock-pay — DEVELOPMENT/TEST ONLY (the route exists only with the mock
     * gateway). Pretends the student paid (or failed) in Checkout. A success returns the
     * signed handler fields for POST /checkout/verify, so the real verification path runs.
     */
    async mockPay(auth: AuthContext, input: MockPayRequest): Promise<MockPayResponse> {
      if (!(gateway instanceof MockPaymentGateway)) throw notFound('Route');
      const order = await ownOrder(auth, input.orderId);
      if (order.status !== 'PENDING' || !order.gatewayOrderId) {
        throw new AppError(409, 'ILLEGAL_STATE', 'This order is not awaiting payment.');
      }
      if (input.outcome === 'failure') {
        const { payment } = gateway.simulatePayment(order.gatewayOrderId, { status: 'failed' });
        const result = await payments.applyGatewayState(order.id, payment, 'mock');
        return { orderStatus: result.orderStatus ?? order.status, verify: null };
      }
      const { payment, signature } = gateway.simulatePayment(order.gatewayOrderId);
      return {
        orderStatus: order.status,
        verify: {
          orderId: order.id,
          razorpay_order_id: order.gatewayOrderId,
          razorpay_payment_id: payment.id,
          razorpay_signature: signature,
        },
      };
    },
  };
}

export type CheckoutService = ReturnType<typeof createCheckoutService>;
