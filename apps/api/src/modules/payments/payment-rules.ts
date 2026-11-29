import { MIN_GATEWAY_AMOUNT_PAISE, type PaymentStatus } from '@avp/shared';
import type { GatewayPayment } from '../../providers/payment/index.js';

// Pure payment and coupon rules (docs/ARCHITECTURE.md §6.3, PRD §4.11), free of I/O so they are
// unit-tested directly.

// ─────────────── Payment state machine (ARCHITECTURE.md §6.3) ───────────────

/** Legal forward transitions. Anything else is ignored and logged as illegal. */
export const PAYMENT_TRANSITIONS: Readonly<Record<PaymentStatus, readonly PaymentStatus[]>> = {
  PENDING: ['AUTHORIZED', 'PAID', 'FAILED'],
  AUTHORIZED: ['PAID', 'FAILED'],
  PAID: ['REFUND_PENDING'],
  REFUND_PENDING: ['PARTIALLY_REFUNDED', 'REFUNDED'],
  PARTIALLY_REFUNDED: ['REFUND_PENDING'],
  // A late capture after a failure report (logged as an alert by the service).
  FAILED: ['PAID'],
  REFUNDED: [],
};

export type TransitionVerdict = 'apply' | 'same' | 'illegal';

export function paymentTransition(from: PaymentStatus, to: PaymentStatus): TransitionVerdict {
  if (from === to) return 'same';
  return PAYMENT_TRANSITIONS[from].includes(to) ? 'apply' : 'illegal';
}

/**
 * The payment status a gateway state asks for. `created` asks for nothing. A `refunded` payment
 * that was captured had its money taken and returned later; refunds themselves are tracked
 * through Refund rows, so it maps to PAID. One that was never captured is an authorization the
 * gateway released on its own (no money taken, ARCHITECTURE.md §6.3), so it maps to FAILED.
 */
export function targetPaymentStatus(
  payment: Pick<GatewayPayment, 'status' | 'captured'>,
): PaymentStatus | null {
  switch (payment.status) {
    case 'created':
      return null;
    case 'authorized':
      return 'AUTHORIZED';
    case 'captured':
      return 'PAID';
    case 'refunded':
      return payment.captured ? 'PAID' : 'FAILED';
    case 'failed':
      return 'FAILED';
  }
}

/** Payment statuses in which money was captured. */
export const CAPTURED_STATUSES: readonly PaymentStatus[] = [
  'PAID',
  'REFUND_PENDING',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
];

/** What can still be refunded: captured − already refunded − refunds in flight. */
export function refundablePaise(payment: {
  status: PaymentStatus;
  amountPaise: number;
  amountRefundedPaise: number;
  pendingRefundPaise: number;
}): number {
  if (!CAPTURED_STATUSES.includes(payment.status)) return 0;
  return Math.max(
    0,
    payment.amountPaise - payment.amountRefundedPaise - payment.pendingRefundPaise,
  );
}

/** A payment's status once no refund is in flight. */
export function settledRefundStatus(payment: {
  amountPaise: number;
  amountRefundedPaise: number;
}): PaymentStatus {
  if (payment.amountRefundedPaise <= 0) return 'PAID';
  return payment.amountRefundedPaise >= payment.amountPaise ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
}

// ─────────────── Coupons & pricing (PRD §4.11) ───────────────

export interface CouponRule {
  type: 'PERCENT' | 'FIXED';
  percentOff: number | null;
  amountOffPaise: number | null;
  maxDiscountPaise: number | null;
  minOrderPaise: number;
  startsAt: Date | null;
  expiresAt: Date | null;
  maxRedemptions: number | null;
  perUserLimit: number;
  appliesToAllCourses: boolean;
  isActive: boolean;
}

export interface CouponUsage {
  /** Reserved + confirmed uses by everyone. */
  total: number;
  /** Reserved + confirmed uses by this student. */
  byUser: number;
}

/** Why a coupon cannot be used (shown to the student), or null when it can. */
export function couponIneligibility(
  coupon: CouponRule,
  context: {
    courseId: string;
    couponCourseIds: readonly string[];
    subtotalPaise: number;
    now: Date;
  },
  usage: CouponUsage,
): string | null {
  const now = context.now.getTime();
  if (!coupon.isActive) return 'This coupon is not active.';
  if (coupon.startsAt && coupon.startsAt.getTime() > now) return 'This coupon is not valid yet.';
  if (coupon.expiresAt && coupon.expiresAt.getTime() <= now) return 'This coupon has expired.';
  if (!coupon.appliesToAllCourses && !context.couponCourseIds.includes(context.courseId)) {
    return 'This coupon does not apply to this course.';
  }
  if (context.subtotalPaise < coupon.minOrderPaise) {
    return 'The price is below this coupon’s minimum amount.';
  }
  if (coupon.maxRedemptions !== null && usage.total >= coupon.maxRedemptions) {
    return 'This coupon has been used up.';
  }
  if (usage.byUser >= coupon.perUserLimit) return 'You have already used this coupon.';
  return null;
}

/** The discount a coupon gives on a price (never more than the price). */
export function couponDiscountPaise(coupon: CouponRule, subtotalPaise: number): number {
  let discount =
    coupon.type === 'PERCENT'
      ? Math.floor((subtotalPaise * (coupon.percentOff ?? 0)) / 100)
      : (coupon.amountOffPaise ?? 0);
  if (coupon.maxDiscountPaise !== null) discount = Math.min(discount, coupon.maxDiscountPaise);
  return Math.max(0, Math.min(discount, subtotalPaise));
}

export interface OrderPrice {
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
}

/**
 * Final price. Razorpay cannot charge less than ₹1 (MIN_GATEWAY_AMOUNT_PAISE), so a discount
 * that would leave 1–99 paise is reduced to leave exactly ₹1; a full discount stays free.
 */
export function priceOrder(subtotalPaise: number, discountPaise: number): OrderPrice {
  let discount = Math.max(0, Math.min(discountPaise, subtotalPaise));
  const total = subtotalPaise - discount;
  if (total > 0 && total < MIN_GATEWAY_AMOUNT_PAISE && discount > 0) {
    discount = Math.max(0, subtotalPaise - MIN_GATEWAY_AMOUNT_PAISE);
  }
  return { subtotalPaise, discountPaise: discount, totalPaise: subtotalPaise - discount };
}
