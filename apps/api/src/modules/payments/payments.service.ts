import type { Logger } from 'pino';
import { formatPaise, type CreateRefundRequest, type PaymentStatus } from '@avp/shared';
import type { Env } from '../../config/env.js';
import type { OrderStatus, Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import {
  PaymentGatewayError,
  type GatewayPayment,
  type GatewayRefund,
  type PaymentGateway,
  type VerifiedPaymentWebhook,
} from '../../providers/payment/index.js';
import { AppError } from '../../utils/app-error.js';
import { isRetryableWebhook } from '../../utils/webhook-events.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { revokeCertificateWithEnrollment } from '../certificates/certificate-revocation.js';
import { isUniqueViolation, notFound } from '../courses/course-helpers.js';
import type { EmailService } from '../email/email.service.js';
import { createEnrollment } from '../enrollments/enrollments.service.js';
import { getRevokeOnFullRefund } from '../settings/settings.service.js';
import { confirmRedemption, releaseRedemption } from './coupons.service.js';
import {
  CAPTURED_STATUSES,
  paymentTransition,
  refundablePaise,
  settledRefundStatus,
  targetPaymentStatus,
  type TransitionVerdict,
} from './payment-rules.js';

// Payment state (docs/ARCHITECTURE.md §6). Every gateway report — the verify endpoint, webhooks,
// the reconcile job, an admin sync — goes through `applyGatewayState`, which runs in one
// transaction holding the order's row lock. It is forward-only and idempotent, so reports may
// arrive in any order and any number of times and still end in the same state, with at most one
// enrollment per order.

type Tx = Prisma.TransactionClient;

export interface PaymentServiceDeps {
  prisma: PrismaClient;
  gateway: PaymentGateway;
  logger: Logger;
  emailService: EmailService;
  env: Pick<Env, 'APP_URL'>;
}

export type GatewaySource = 'verify' | 'webhook' | 'reconcile' | 'sync' | 'mock';

export interface ApplyResult {
  /** `ignored`: the report did not belong to the order (logged); nothing was written. */
  outcome: 'applied' | 'unchanged' | 'ignored';
  orderStatus: OrderStatus | null;
  paymentStatus: PaymentStatus | null;
}

/** Orders that hold money (captured at some point). */
export const ORDER_CAPTURED_STATUSES: OrderStatus[] = ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'];

/** Which email a payment outcome sends: paid with access, paid without access, or failed. */
type OrderEmail = 'paid' | 'paid-no-access' | 'failed';

/** How long a refund whose create call got no answer waits before it counts as failed. */
const UNCONFIRMED_REFUND_GRACE_MS = 60 * 60_000;
/** Reconcile looks at pending orders older than this (the verify call normally settles them). */
export const RECONCILE_AFTER_MS = 15 * 60_000;
/** Cleanup cancels pending orders older than this (abandoned checkouts). */
export const STALE_ORDER_MS = 2 * 60 * 60_000;
/** Reconcile re-reads failed and cancelled orders this young, in case of a late capture. */
export const LATE_CAPTURE_WINDOW_MS = 3 * 24 * 60 * 60_000;
const BATCH_SIZE = 100;

const orderLockSelect = {
  id: true,
  orderNumber: true,
  userId: true,
  status: true,
  totalPaise: true,
  currency: true,
  gatewayOrderId: true,
  items: { select: { courseId: true, courseTitleSnapshot: true } },
} as const satisfies Prisma.OrderSelect;

type LockedOrder = Prisma.OrderGetPayload<{ select: typeof orderLockSelect }>;

/** Locks the order row until the transaction ends; null if it does not exist. */
export async function lockOrder(tx: Tx, orderId: string): Promise<LockedOrder | null> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
  if (rows.length === 0) return null;
  return tx.order.findUniqueOrThrow({ where: { id: orderId }, select: orderLockSelect });
}

async function lockPayment(tx: Tx, paymentId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM payments WHERE id = ${paymentId} FOR UPDATE`;
  if (rows.length === 0) return null;
  return tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
}

/** True when an order has a payment that is authorized or captured. */
async function hasLivePayment(tx: Tx, orderId: string): Promise<boolean> {
  const live = await tx.payment.count({
    where: { orderId, status: { in: ['AUTHORIZED', ...CAPTURED_STATUSES] } },
  });
  return live > 0;
}

/**
 * Marks an order PAID inside the caller's transaction: confirms the coupon and enrolls the
 * student (source PURCHASE). Enrollment is idempotent per order. If the student cannot be
 * enrolled (e.g. they already have access through another order), the money stays recorded and
 * the problem is logged and audit-logged; the admin overview lists such orders ("paid without
 * enrollment") until someone refunds or enrolls them. Returns whether the order now has an
 * enrollment, so the student is not told "the course is in your dashboard" when it is not.
 */
export async function fulfilOrder(
  tx: Tx,
  order: Pick<LockedOrder, 'id' | 'userId' | 'status' | 'items'>,
  now: Date,
  logger: Logger,
): Promise<{ enrolled: boolean }> {
  if (order.status !== 'PAID') {
    await tx.order.update({ where: { id: order.id }, data: { status: 'PAID', paidAt: now } });
  }
  if ((await confirmRedemption(tx, order.id)) === 'late') {
    logger.warn({ orderId: order.id }, 'coupon.late_confirm');
  }
  const existing = await tx.enrollment.count({ where: { orderId: order.id } });
  if (existing > 0) return { enrolled: true };
  let enrolled = false;
  for (const item of order.items) {
    try {
      await createEnrollment(tx, {
        userId: order.userId,
        courseId: item.courseId,
        source: 'PURCHASE',
        orderId: order.id,
        // The student paid: only an existing active enrollment stops this (checkout already
        // applied the self-service rules), and a course archived meanwhile is still delivered.
        selfService: false,
        allowedCourseStatuses: ['PUBLISHED', 'ARCHIVED'],
        now,
      });
      enrolled = true;
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      logger.error(
        { orderId: order.id, courseId: item.courseId, code: err.code },
        'payment.paid_without_enrollment',
      );
      await recordAudit(tx, {
        actorUserId: null,
        action: 'payment.paid_without_enrollment',
        entityType: 'Order',
        entityId: order.id,
        metadata: { courseId: item.courseId, code: err.code },
      });
    }
  }
  return { enrolled };
}

export function createPaymentService({
  prisma,
  gateway,
  logger,
  emailService,
  env,
}: PaymentServiceDeps) {
  const appUrl = env.APP_URL.replace(/\/$/, '');
  const gatewayName = gateway.name.toUpperCase();

  async function sendOrderEmail(orderId: string, kind: OrderEmail): Promise<void> {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        orderNumber: true,
        totalPaise: true,
        user: { select: { id: true, name: true, email: true } },
        items: {
          take: 1,
          select: { courseId: true, courseTitleSnapshot: true, course: { select: { slug: true } } },
        },
      },
    });
    const item = order?.items[0];
    if (!order || !item) return;
    if (kind === 'paid') {
      await emailService.send({
        template: 'payment.purchase-success',
        to: order.user.email,
        userId: order.user.id,
        data: {
          name: order.user.name,
          orderNumber: order.orderNumber,
          courseTitle: item.courseTitleSnapshot,
          amount: formatPaise(order.totalPaise),
          courseUrl: `${appUrl}/learn/${item.courseId}`,
        },
      });
    } else if (kind === 'paid-no-access') {
      await emailService.send({
        template: 'payment.received-no-access',
        to: order.user.email,
        userId: order.user.id,
        data: {
          name: order.user.name,
          orderNumber: order.orderNumber,
          courseTitle: item.courseTitleSnapshot,
          amount: formatPaise(order.totalPaise),
        },
      });
    } else {
      await emailService.send({
        template: 'payment.failed',
        to: order.user.email,
        userId: order.user.id,
        data: {
          name: order.user.name,
          orderNumber: order.orderNumber,
          courseTitle: item.courseTitleSnapshot,
          retryUrl: `${appUrl}/courses/${item.course.slug}`,
        },
      });
    }
  }

  /**
   * Applies one gateway report about a payment of `orderId` (ARCHITECTURE.md §6.2). The caller
   * has authenticated the report (checkout signature + API fetch, signed webhook, or our own
   * API call). Order, amount and currency must match the order or nothing is written.
   */
  async function applyGatewayState(
    orderId: string,
    payment: GatewayPayment,
    source: GatewaySource,
  ): Promise<ApplyResult> {
    const now = new Date();
    type Outcome = ApplyResult & { email: OrderEmail | null };
    const result = await runTransaction(prisma, async (tx): Promise<Outcome> => {
      let email: Outcome['email'] = null;
      const order = await lockOrder(tx, orderId);
      if (!order) return { outcome: 'ignored', orderStatus: null, paymentStatus: null, email };
      const context = { orderId, gatewayPaymentId: payment.id, source };
      if (
        payment.orderId !== order.gatewayOrderId ||
        payment.amountPaise !== order.totalPaise ||
        payment.currency !== order.currency
      ) {
        logger.error(
          {
            ...context,
            expected: {
              order: order.gatewayOrderId,
              amount: order.totalPaise,
              currency: order.currency,
            },
            got: {
              order: payment.orderId,
              amount: payment.amountPaise,
              currency: payment.currency,
            },
          },
          'payment.mismatch',
        );
        return { outcome: 'ignored', orderStatus: order.status, paymentStatus: null, email };
      }

      const target = targetPaymentStatus(payment);
      let row = await tx.payment.findUnique({ where: { gatewayPaymentId: payment.id } });
      if (row && row.orderId !== order.id) {
        logger.error({ ...context, recordedOrderId: row.orderId }, 'payment.order_conflict');
        return { outcome: 'ignored', orderStatus: order.status, paymentStatus: row.status, email };
      }
      if (!row && target === null) {
        return { outcome: 'unchanged', orderStatus: order.status, paymentStatus: null, email };
      }
      let changed = false;
      if (!row) {
        row = await tx.payment.create({
          data: {
            orderId: order.id,
            gateway: gatewayName,
            gatewayPaymentId: payment.id,
            status: 'PENDING',
            amountPaise: payment.amountPaise,
            currency: payment.currency,
            method: payment.method,
          },
        });
        changed = true;
      }

      const previous = row.status;
      let verdict: TransitionVerdict = 'same';
      const data: Prisma.PaymentUpdateInput = {};
      if (target) {
        verdict = paymentTransition(previous, target);
        if (verdict === 'illegal') {
          logger.warn({ ...context, from: previous, to: target }, 'payment.illegal_transition');
        } else if (verdict === 'apply') {
          data.status = target;
          if (target === 'PAID') data.capturedAt = now;
          if (target === 'FAILED') {
            const released = payment.status === 'refunded';
            if (released) logger.warn(context, 'payment.released_without_capture');
            data.errorCode = payment.errorCode;
            data.errorDescription =
              payment.errorDescription ??
              (released ? 'Authorization released by the gateway without capture' : null);
          }
          if (previous === 'FAILED' && target === 'PAID') {
            logger.error(context, 'payment.late_capture');
          }
        }
      }
      if (payment.method && !row.method) data.method = payment.method;
      if (source === 'verify' && !row.signatureVerifiedAt) data.signatureVerifiedAt = now;
      if (source === 'webhook' && !row.webhookConfirmedAt) data.webhookConfirmedAt = now;
      if (Object.keys(data).length > 0) {
        row = await tx.payment.update({ where: { id: row.id }, data });
        changed = changed || verdict === 'apply';
      }

      let orderStatus = order.status;
      if (
        CAPTURED_STATUSES.includes(row.status) &&
        !ORDER_CAPTURED_STATUSES.includes(orderStatus)
      ) {
        if (orderStatus !== 'PENDING') {
          logger.error({ ...context, orderStatus }, 'payment.captured_after_order_closed');
        }
        const { enrolled } = await fulfilOrder(tx, order, now, logger);
        orderStatus = 'PAID';
        email = enrolled ? 'paid' : 'paid-no-access';
        changed = true;
      } else if (
        row.status === 'FAILED' &&
        verdict === 'apply' &&
        orderStatus === 'PENDING' &&
        !(await hasLivePayment(tx, order.id))
      ) {
        await tx.order.update({ where: { id: order.id }, data: { status: 'FAILED' } });
        await releaseRedemption(tx, order.id);
        orderStatus = 'FAILED';
        email = 'failed';
      }
      return {
        outcome: changed ? 'applied' : 'unchanged',
        orderStatus,
        paymentStatus: row.status,
        email,
      };
    });
    if (result.email) await sendOrderEmail(orderId, result.email);
    return {
      outcome: result.outcome,
      orderStatus: result.orderStatus,
      paymentStatus: result.paymentStatus,
    };
  }

  /** Asks the gateway about every attempt on an order and applies each one. */
  async function syncOrder(
    order: { id: string; gatewayOrderId: string | null },
    source: GatewaySource,
  ): Promise<void> {
    if (!order.gatewayOrderId) return;
    const payments = await gateway.fetchOrderPayments(order.gatewayOrderId);
    for (const payment of payments) await applyGatewayState(order.id, payment, source);
  }

  // ─────────────── Refunds (ARCHITECTURE.md §6.4) ───────────────

  /**
   * Revokes the order's enrollments after a refund that takes access away, and the students'
   * certificates for those courses with them (certificate-revocation.ts).
   */
  async function revokeOrderEnrollments(
    tx: Tx,
    orderId: string,
    now: Date,
    actorUserId: string | null,
  ): Promise<number> {
    const where = { orderId, status: { in: ['ACTIVE' as const, 'EXPIRED' as const] } };
    const enrollments = await tx.enrollment.findMany({
      where,
      select: { userId: true, courseId: true },
    });
    const result = await tx.enrollment.updateMany({
      where,
      data: { status: 'REVOKED', activeKey: null, revokedAt: now, revokedReason: 'Refunded' },
    });
    for (const { userId, courseId } of enrollments) {
      await revokeCertificateWithEnrollment(tx, {
        userId,
        courseId,
        reason: 'Revoked with the enrollment: the course purchase was refunded',
        actorUserId,
        now,
      });
    }
    return result.count;
  }

  /** The order's status from its payments' refund totals. */
  async function settleOrderAfterRefund(tx: Tx, orderId: string): Promise<void> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { status: true, totalPaise: true },
    });
    if (!ORDER_CAPTURED_STATUSES.includes(order.status)) return;
    const sum = await tx.payment.aggregate({
      where: { orderId, status: { in: [...CAPTURED_STATUSES] } },
      _sum: { amountRefundedPaise: true },
    });
    const refunded = sum._sum.amountRefundedPaise ?? 0;
    const status: OrderStatus =
      refunded <= 0 ? 'PAID' : refunded >= order.totalPaise ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    if (status !== order.status)
      await tx.order.update({ where: { id: orderId }, data: { status } });
  }

  /**
   * Settles a PENDING refund (gateway said processed or failed). Idempotent: a refund that is
   * already final is left alone.
   */
  async function finalizeRefund(
    refundId: string,
    outcome: 'processed' | 'failed',
    gatewayRefund: GatewayRefund | null,
    source: GatewaySource,
  ): Promise<'applied' | 'unchanged'> {
    const now = new Date();
    const head = await prisma.refund.findUnique({
      where: { id: refundId },
      select: { paymentId: true },
    });
    if (!head) return 'unchanged';
    return runTransaction(prisma, async (tx) => {
      const payment = await lockPayment(tx, head.paymentId);
      const refund = await tx.refund.findUniqueOrThrow({ where: { id: refundId } });
      if (!payment || refund.status !== 'PENDING') return 'unchanged';
      if (gatewayRefund && gatewayRefund.amountPaise !== refund.amountPaise) {
        logger.error({ refundId, source }, 'refund.amount_mismatch');
      }
      const otherPending = await tx.refund.count({
        where: { paymentId: payment.id, status: 'PENDING', id: { not: refund.id } },
      });
      const refunded =
        outcome === 'processed'
          ? Math.min(payment.amountPaise, payment.amountRefundedPaise + refund.amountPaise)
          : payment.amountRefundedPaise;
      const nextStatus: PaymentStatus =
        otherPending > 0
          ? 'REFUND_PENDING'
          : settledRefundStatus({
              amountPaise: payment.amountPaise,
              amountRefundedPaise: refunded,
            });
      if (
        payment.status !== nextStatus &&
        paymentTransition(payment.status, nextStatus) === 'illegal'
      ) {
        // REFUND_PENDING → PAID (a failed refund) is the one move the table does not list: the
        // refund never happened, so the payment returns to where it was.
        if (!(payment.status === 'REFUND_PENDING' && nextStatus === 'PAID')) {
          logger.warn(
            { refundId, from: payment.status, to: nextStatus },
            'payment.illegal_transition',
          );
        }
      }
      await tx.refund.update({
        where: { id: refund.id },
        data: {
          status: outcome === 'processed' ? 'PROCESSED' : 'FAILED',
          processedAt: outcome === 'processed' ? now : null,
          ...(gatewayRefund && !refund.gatewayRefundId
            ? { gatewayRefundId: gatewayRefund.id }
            : {}),
        },
      });
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: nextStatus, amountRefundedPaise: refunded },
      });
      let revoked = 0;
      if (outcome === 'processed') {
        await settleOrderAfterRefund(tx, payment.orderId);
        if (refund.revokeEnrollment)
          revoked = await revokeOrderEnrollments(tx, payment.orderId, now, refund.requestedById);
      }
      await recordAudit(tx, {
        actorUserId: null,
        action: outcome === 'processed' ? 'refund.processed' : 'refund.failed',
        entityType: 'Refund',
        entityId: refund.id,
        metadata: {
          paymentId: payment.id,
          orderId: payment.orderId,
          amountPaise: refund.amountPaise,
          source,
          enrollmentsRevoked: revoked,
        },
      });
      return 'applied';
    });
  }

  /** Brings PENDING refunds of a payment up to date with the gateway. */
  async function syncPendingRefunds(paymentId: string, source: GatewaySource): Promise<void> {
    const pending = await prisma.refund.findMany({
      where: { paymentId, status: 'PENDING' },
      select: {
        id: true,
        gatewayRefundId: true,
        createdAt: true,
        payment: { select: { gatewayPaymentId: true } },
      },
    });
    const gatewayPaymentId = pending[0]?.payment.gatewayPaymentId;
    if (!gatewayPaymentId) return;
    const known = await gateway.fetchRefunds(gatewayPaymentId);
    for (const refund of pending) {
      const match = known.find(
        (g) => g.id === refund.gatewayRefundId || (g.receipt !== null && g.receipt === refund.id),
      );
      if (!match) {
        // The create call never reached the gateway: after a grace period it did not happen.
        if (
          !refund.gatewayRefundId &&
          Date.now() - refund.createdAt.getTime() > UNCONFIRMED_REFUND_GRACE_MS
        ) {
          await finalizeRefund(refund.id, 'failed', null, source);
        }
        continue;
      }
      if (!refund.gatewayRefundId) {
        await prisma.refund.update({
          where: { id: refund.id },
          data: { gatewayRefundId: match.id },
        });
      }
      if (match.status !== 'pending') await finalizeRefund(refund.id, match.status, match, source);
    }
  }

  async function adminPaymentOrThrow(paymentId: string) {
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      select: { id: true, orderId: true, gatewayPaymentId: true },
    });
    if (!payment) throw notFound('Payment');
    return payment;
  }

  const gatewayUnavailable = () =>
    new AppError(
      502,
      'PROVIDER_ERROR',
      'The payment service is not responding. Please try again in a moment.',
    );

  return {
    applyGatewayState,

    /** Checks the gateway for a payment id and applies what it says (checkout verify). */
    async fetchPayment(gatewayPaymentId: string): Promise<GatewayPayment | null> {
      try {
        return await gateway.fetchPayment(gatewayPaymentId);
      } catch (err) {
        logger.error({ err, gatewayPaymentId }, 'Payment gateway call failed');
        throw gatewayUnavailable();
      }
    },

    gatewayUnavailable,

    /**
     * A verified Razorpay webhook (POST /webhooks/razorpay). Recorded once per event id;
     * duplicates are skipped, a delivery that failed earlier — or never finished, e.g. the
     * process restarted mid-way — is processed again. Events for unknown orders/refunds and
     * unhandled event types are recorded as IGNORED.
     */
    async handleWebhook(
      event: VerifiedPaymentWebhook,
    ): Promise<'processed' | 'ignored' | 'duplicate'> {
      let record: { id: string; attempts: number };
      const payload: Prisma.InputJsonObject = {
        event: event.event,
        paymentId: event.payment?.id ?? null,
        gatewayOrderId: event.payment?.orderId ?? null,
        paymentStatus: event.payment?.status ?? null,
        amountPaise: event.payment?.amountPaise ?? event.refund?.amountPaise ?? null,
        refundId: event.refund?.id ?? null,
        refundStatus: event.refund?.status ?? null,
      };
      try {
        record = await prisma.webhookEvent.create({
          data: { provider: 'RAZORPAY', eventId: event.eventId, eventType: event.event, payload },
          select: { id: true, attempts: true },
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        const existing = await prisma.webhookEvent.findUniqueOrThrow({
          where: { provider_eventId: { provider: 'RAZORPAY', eventId: event.eventId } },
          select: { id: true, attempts: true, status: true, receivedAt: true },
        });
        if (!isRetryableWebhook(existing)) return 'duplicate';
        record = existing;
      }

      const finish = async (status: 'PROCESSED' | 'IGNORED', error: string | null = null) => {
        await prisma.webhookEvent.update({
          where: { id: record.id },
          data: { status, processedAt: new Date(), attempts: record.attempts + 1, error },
        });
        return status === 'PROCESSED' ? ('processed' as const) : ('ignored' as const);
      };

      try {
        if (event.event.startsWith('refund.')) {
          const refund = event.refund;
          if (!refund || (event.event !== 'refund.processed' && event.event !== 'refund.failed')) {
            return await finish('IGNORED', 'unhandled refund event');
          }
          const row = await prisma.refund.findFirst({
            where: {
              OR: [
                { gatewayRefundId: refund.id },
                ...(refund.receipt
                  ? [{ id: refund.receipt, payment: { gatewayPaymentId: refund.paymentId } }]
                  : []),
              ],
            },
            select: { id: true },
          });
          if (!row) {
            logger.warn({ gatewayRefundId: refund.id }, 'Refund webhook for an unknown refund');
            return await finish('IGNORED', 'unknown refund');
          }
          await finalizeRefund(
            row.id,
            event.event === 'refund.processed' ? 'processed' : 'failed',
            refund,
            'webhook',
          );
          return await finish('PROCESSED');
        }

        const handled = ['payment.authorized', 'payment.captured', 'payment.failed', 'order.paid'];
        const payment = event.payment;
        if (!handled.includes(event.event) || !payment) {
          return await finish('IGNORED', 'unhandled event');
        }
        const order = payment.orderId
          ? await prisma.order.findUnique({
              where: { gatewayOrderId: payment.orderId },
              select: { id: true },
            })
          : null;
        if (!order) {
          logger.warn({ gatewayOrderId: payment.orderId }, 'Payment webhook for an unknown order');
          return await finish('IGNORED', 'unknown order');
        }
        const result = await applyGatewayState(order.id, payment, 'webhook');
        return await finish(
          result.outcome === 'ignored' ? 'IGNORED' : 'PROCESSED',
          result.outcome === 'ignored' ? 'payment does not match the order' : null,
        );
      } catch (err) {
        await prisma.webhookEvent.update({
          where: { id: record.id },
          data: {
            status: 'FAILED',
            attempts: record.attempts + 1,
            error: err instanceof Error ? err.message.slice(0, 500) : 'unknown error',
          },
        });
        throw err;
      }
    },

    /**
     * POST /admin/payments/:paymentId/refunds. The Refund row (PENDING, unique idempotency key)
     * and REFUND_PENDING are committed before the gateway call, so a repeated or concurrent
     * request can never refund twice. The gateway's answer — or a later webhook / sync —
     * settles it.
     */
    async requestRefund(
      auth: AuthContext,
      paymentId: string,
      input: CreateRefundRequest,
      meta: RequestMeta,
    ): Promise<{ refundId: string }> {
      let created: { id: string; amountPaise: number; gatewayPaymentId: string; orderId: string };
      try {
        created = await runTransaction(prisma, async (tx) => {
          const payment = await lockPayment(tx, paymentId);
          if (!payment) throw notFound('Payment');
          const duplicate = await tx.refund.findUnique({
            where: { idempotencyKey: input.idempotencyKey },
            select: { id: true },
          });
          if (duplicate) throw duplicateRefund();
          if (payment.status === 'REFUND_PENDING') {
            throw new AppError(
              409,
              'ILLEGAL_STATE',
              'A refund of this payment is still being processed. Try again once it settles.',
            );
          }
          if (payment.status !== 'PAID' && payment.status !== 'PARTIALLY_REFUNDED') {
            throw new AppError(409, 'ILLEGAL_STATE', 'Only captured payments can be refunded.');
          }
          const pending = await tx.refund.aggregate({
            where: { paymentId, status: 'PENDING' },
            _sum: { amountPaise: true },
          });
          const refundable = refundablePaise({
            ...payment,
            pendingRefundPaise: pending._sum.amountPaise ?? 0,
          });
          if (input.amountPaise > refundable) {
            throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
              {
                path: 'amountPaise',
                message: `At most ${formatPaise(refundable)} (${refundable} paise) can be refunded.`,
              },
            ]);
          }
          const full = payment.amountRefundedPaise + input.amountPaise >= payment.amountPaise;
          // Default (no enrollmentAction): a full refund revokes unless the admin setting
          // 'refunds.revokeEnrollmentOnFullRefund' is off (D6).
          const revokeEnrollment = input.enrollmentAction
            ? input.enrollmentAction === 'REVOKE'
            : full && (await getRevokeOnFullRefund(tx));
          const refund = await tx.refund.create({
            data: {
              paymentId,
              idempotencyKey: input.idempotencyKey,
              amountPaise: input.amountPaise,
              reason: input.reason,
              revokeEnrollment,
              requestedById: auth.user.id,
            },
            select: { id: true, amountPaise: true },
          });
          await tx.payment.update({ where: { id: paymentId }, data: { status: 'REFUND_PENDING' } });
          await recordAudit(tx, {
            actorUserId: auth.user.id,
            action: 'refund.request',
            entityType: 'Refund',
            entityId: refund.id,
            metadata: {
              paymentId,
              orderId: payment.orderId,
              amountPaise: input.amountPaise,
              reason: input.reason,
              revokeEnrollment,
              full,
            },
            meta,
          });
          return {
            ...refund,
            gatewayPaymentId: payment.gatewayPaymentId,
            orderId: payment.orderId,
          };
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw duplicateRefund();
        throw err;
      }

      let gatewayRefund: GatewayRefund;
      try {
        gatewayRefund = await gateway.createRefund({
          gatewayPaymentId: created.gatewayPaymentId,
          amountPaise: created.amountPaise,
          receipt: created.id,
          notes: { refundId: created.id, orderId: created.orderId },
        });
      } catch (err) {
        if (err instanceof PaymentGatewayError && err.rejected) {
          logger.warn({ err, refundId: created.id }, 'Gateway refused the refund');
          await finalizeRefund(created.id, 'failed', null, 'sync');
          throw new AppError(
            409,
            'ILLEGAL_STATE',
            `The payment gateway refused the refund. ${err.message}`,
          );
        }
        // Unknown outcome: the refund stays PENDING; the reconcile job asks the gateway later.
        logger.error({ err, refundId: created.id }, 'Refund call failed with unknown outcome');
        throw new AppError(
          502,
          'PROVIDER_ERROR',
          'The refund was recorded, but the payment service did not answer. It will be checked again automatically.',
        );
      }
      await prisma.refund.update({
        where: { id: created.id },
        data: {
          gatewayRefundId: gatewayRefund.id,
          gatewayResponse: {
            id: gatewayRefund.id,
            status: gatewayRefund.status,
            amount: gatewayRefund.amountPaise,
          },
        },
      });
      if (gatewayRefund.status !== 'pending') {
        await finalizeRefund(created.id, gatewayRefund.status, gatewayRefund, 'sync');
      }
      return { refundId: created.id };
    },

    /** POST /admin/payments/:paymentId/sync — re-reads the payment and its refunds. */
    async syncPayment(auth: AuthContext, paymentId: string, meta: RequestMeta): Promise<void> {
      const payment = await adminPaymentOrThrow(paymentId);
      try {
        const remote = await gateway.fetchPayment(payment.gatewayPaymentId);
        if (remote) await applyGatewayState(payment.orderId, remote, 'sync');
        await syncPendingRefunds(payment.id, 'sync');
      } catch (err) {
        if (err instanceof AppError) throw err;
        logger.error({ err, paymentId }, 'Payment sync failed');
        throw gatewayUnavailable();
      }
      await recordAudit(prisma, {
        actorUserId: auth.user.id,
        action: 'payment.sync',
        entityType: 'Payment',
        entityId: paymentId,
        meta,
      });
    },

    /**
     * The `reconcile-payments` job (ARCHITECTURE.md §8): pending orders older than 15 minutes,
     * failed and cancelled orders of the last 3 days, authorized payments and pending refunds
     * are re-read from the gateway. One failure does not stop the batch.
     */
    async reconcile(now = new Date()): Promise<{ checked: number; failed: number }> {
      let checked = 0;
      let failed = 0;
      const syncBatch = async (where: Prisma.OrderWhereInput, statuses: OrderStatus[]) => {
        const orders = await prisma.order.findMany({
          where: { ...where, status: { in: statuses }, gatewayOrderId: { not: null } },
          orderBy: { updatedAt: 'asc' },
          take: BATCH_SIZE,
          select: { id: true, gatewayOrderId: true },
        });
        for (const order of orders) {
          checked += 1;
          try {
            await syncOrder(order, 'reconcile');
            // Touch the row so the next run starts with orders not looked at recently.
            await prisma.order.updateMany({
              where: { id: order.id, status: { in: statuses } },
              data: { updatedAt: now },
            });
          } catch (err) {
            failed += 1;
            logger.warn({ err, orderId: order.id }, 'Payment reconcile failed');
          }
        }
      };
      const settledBefore = new Date(now.getTime() - RECONCILE_AFTER_MS);
      await syncBatch({ createdAt: { lte: settledBefore } }, ['PENDING']);
      // A bank can confirm a UPI/netbanking payment after the order was closed as failed or
      // cancelled, and Razorpay then captures it. The webhook normally reports that; this
      // catches a lost webhook, which would otherwise leave the money taken without access.
      await syncBatch(
        {
          createdAt: { gte: new Date(now.getTime() - LATE_CAPTURE_WINDOW_MS), lte: settledBefore },
        },
        ['FAILED', 'CANCELLED'],
      );
      const payments = await prisma.payment.findMany({
        where: {
          OR: [{ status: 'AUTHORIZED' }, { refunds: { some: { status: 'PENDING' } } }],
        },
        orderBy: { updatedAt: 'asc' },
        take: BATCH_SIZE,
        select: { id: true, orderId: true, gatewayPaymentId: true, status: true },
      });
      for (const payment of payments) {
        checked += 1;
        try {
          if (payment.status === 'AUTHORIZED') {
            const remote = await gateway.fetchPayment(payment.gatewayPaymentId);
            if (remote) await applyGatewayState(payment.orderId, remote, 'reconcile');
          }
          await syncPendingRefunds(payment.id, 'reconcile');
        } catch (err) {
          failed += 1;
          logger.warn({ err, paymentId: payment.id }, 'Payment reconcile failed');
        }
      }
      return { checked, failed };
    },

    /**
     * Part of the `cleanup` job: pending orders older than 2 hours are checked with the gateway
     * once more and, if still unpaid, CANCELLED (kept, never deleted) with their coupon released.
     */
    async cancelStaleOrders(now = new Date()): Promise<{ cancelled: number; failed: number }> {
      const stale = await prisma.order.findMany({
        where: { status: 'PENDING', createdAt: { lte: new Date(now.getTime() - STALE_ORDER_MS) } },
        orderBy: { createdAt: 'asc' },
        take: 500,
        select: { id: true, gatewayOrderId: true },
      });
      let cancelled = 0;
      let failed = 0;
      for (const order of stale) {
        try {
          await syncOrder(order, 'reconcile');
          const done = await runTransaction(prisma, async (tx) => {
            const locked = await lockOrder(tx, order.id);
            if (locked?.status !== 'PENDING' || (await hasLivePayment(tx, order.id))) return false;
            await tx.order.update({ where: { id: order.id }, data: { status: 'CANCELLED' } });
            await releaseRedemption(tx, order.id);
            return true;
          });
          if (done) cancelled += 1;
        } catch (err) {
          failed += 1;
          logger.warn({ err, orderId: order.id }, 'Stale order cleanup failed');
        }
      }
      return { cancelled, failed };
    },

    sendOrderEmail,
  };
}

const duplicateRefund = () =>
  new AppError(409, 'CONFLICT', 'This refund was already requested (same idempotency key).');

export type PaymentService = ReturnType<typeof createPaymentService>;

/** Removes expired sessions and used/expired one-time tokens (part of the `cleanup` job). */
export async function deleteExpiredAuthRecords(
  prisma: PrismaClient,
  now = new Date(),
): Promise<{ sessions: number; tokens: number }> {
  // A week's grace keeps recent sessions visible to support and "session expired" messages.
  const sessionCutoff = new Date(now.getTime() - 7 * 86_400_000);
  const tokenCutoff = new Date(now.getTime() - 86_400_000);
  const sessions = await prisma.userSession.deleteMany({
    where: {
      OR: [
        { expiresAt: { lt: sessionCutoff } },
        { idleExpiresAt: { lt: sessionCutoff } },
        { revokedAt: { lt: sessionCutoff } },
      ],
    },
  });
  const tokenWhere = {
    OR: [{ expiresAt: { lt: tokenCutoff } }, { usedAt: { lt: tokenCutoff } }],
  };
  const [reset, verify, device] = await Promise.all([
    prisma.passwordResetToken.deleteMany({ where: tokenWhere }),
    prisma.emailVerificationToken.deleteMany({ where: tokenWhere }),
    prisma.deviceResetToken.deleteMany({ where: tokenWhere }),
  ]);
  return { sessions: sessions.count, tokens: reset.count + verify.count + device.count };
}
