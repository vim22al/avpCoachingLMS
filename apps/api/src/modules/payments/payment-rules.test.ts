import { describe, expect, it } from 'vitest';
import { PAYMENT_STATUSES } from '@avp/shared';
import {
  couponDiscountPaise,
  couponIneligibility,
  paymentTransition,
  priceOrder,
  refundablePaise,
  settledRefundStatus,
  targetPaymentStatus,
  type CouponRule,
} from './payment-rules.js';

describe('payment state machine', () => {
  it('allows exactly the transitions of ARCHITECTURE.md §6.3', () => {
    const legal = new Set([
      'PENDING>AUTHORIZED',
      'PENDING>PAID',
      'PENDING>FAILED',
      'AUTHORIZED>PAID',
      'AUTHORIZED>FAILED',
      'PAID>REFUND_PENDING',
      'REFUND_PENDING>PARTIALLY_REFUNDED',
      'REFUND_PENDING>REFUNDED',
      'PARTIALLY_REFUNDED>REFUND_PENDING',
      'FAILED>PAID',
    ]);
    for (const from of PAYMENT_STATUSES) {
      for (const to of PAYMENT_STATUSES) {
        const expected = from === to ? 'same' : legal.has(`${from}>${to}`) ? 'apply' : 'illegal';
        expect(paymentTransition(from, to), `${from} → ${to}`).toBe(expected);
      }
    }
  });

  it('never lets a failure downgrade a captured payment', () => {
    for (const from of ['PAID', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED'] as const) {
      expect(paymentTransition(from, 'FAILED')).toBe('illegal');
    }
  });

  it('maps gateway states', () => {
    expect(targetPaymentStatus({ status: 'created', captured: false })).toBeNull();
    expect(targetPaymentStatus({ status: 'authorized', captured: false })).toBe('AUTHORIZED');
    expect(targetPaymentStatus({ status: 'captured', captured: true })).toBe('PAID');
    expect(targetPaymentStatus({ status: 'refunded', captured: true })).toBe('PAID');
    expect(targetPaymentStatus({ status: 'failed', captured: false })).toBe('FAILED');
  });

  it('fails an authorization the gateway refunded without capturing it', () => {
    expect(targetPaymentStatus({ status: 'refunded', captured: false })).toBe('FAILED');
  });
});

describe('refund arithmetic', () => {
  it('subtracts refunded and pending amounts', () => {
    expect(
      refundablePaise({
        status: 'PARTIALLY_REFUNDED',
        amountPaise: 10_000,
        amountRefundedPaise: 3_000,
        pendingRefundPaise: 2_000,
      }),
    ).toBe(5_000);
    expect(
      refundablePaise({
        status: 'FAILED',
        amountPaise: 10_000,
        amountRefundedPaise: 0,
        pendingRefundPaise: 0,
      }),
    ).toBe(0);
  });
  it('settles to PAID, PARTIALLY_REFUNDED or REFUNDED', () => {
    expect(settledRefundStatus({ amountPaise: 100, amountRefundedPaise: 0 })).toBe('PAID');
    expect(settledRefundStatus({ amountPaise: 100, amountRefundedPaise: 40 })).toBe(
      'PARTIALLY_REFUNDED',
    );
    expect(settledRefundStatus({ amountPaise: 100, amountRefundedPaise: 100 })).toBe('REFUNDED');
  });
});

const NOW = new Date('2027-01-10T00:00:00Z');
const base: CouponRule = {
  type: 'PERCENT',
  percentOff: 10,
  amountOffPaise: null,
  maxDiscountPaise: null,
  minOrderPaise: 0,
  startsAt: null,
  expiresAt: null,
  maxRedemptions: null,
  perUserLimit: 1,
  appliesToAllCourses: true,
  isActive: true,
};
const ctx = { courseId: 'c1', couponCourseIds: [], subtotalPaise: 50_000, now: NOW };
const unused = { total: 0, byUser: 0 };

describe('coupon eligibility', () => {
  it('accepts a plain active coupon', () => {
    expect(couponIneligibility(base, ctx, unused)).toBeNull();
  });
  it.each([
    [{ isActive: false }, /not active/],
    [{ startsAt: new Date('2027-01-11T00:00:00Z') }, /not valid yet/],
    [{ expiresAt: NOW }, /expired/],
    [{ appliesToAllCourses: false }, /does not apply/],
    [{ minOrderPaise: 50_001 }, /minimum/],
  ] as const)('refuses %j', (change, message) => {
    expect(couponIneligibility({ ...base, ...change }, ctx, unused)).toMatch(message);
  });
  it('honours course scope, global and per-user limits', () => {
    const scoped = { ...base, appliesToAllCourses: false };
    expect(couponIneligibility(scoped, { ...ctx, couponCourseIds: ['c1'] }, unused)).toBeNull();
    expect(
      couponIneligibility({ ...base, maxRedemptions: 3 }, ctx, { total: 3, byUser: 0 }),
    ).toMatch(/used up/);
    expect(
      couponIneligibility({ ...base, perUserLimit: 2 }, ctx, { total: 5, byUser: 1 }),
    ).toBeNull();
    expect(couponIneligibility(base, ctx, { total: 1, byUser: 1 })).toMatch(/already used/);
  });
});

describe('pricing', () => {
  it('computes percent and fixed discounts with caps', () => {
    expect(couponDiscountPaise(base, 49_999)).toBe(4_999);
    expect(couponDiscountPaise({ ...base, maxDiscountPaise: 1_000 }, 50_000)).toBe(1_000);
    expect(
      couponDiscountPaise(
        { ...base, type: 'FIXED', percentOff: null, amountOffPaise: 70_000 },
        50_000,
      ),
    ).toBe(50_000);
    expect(couponDiscountPaise({ ...base, percentOff: 100 }, 50_000)).toBe(50_000);
  });
  it('keeps at least ₹1 unless the order is free', () => {
    expect(priceOrder(50_000, 49_950)).toEqual({
      subtotalPaise: 50_000,
      discountPaise: 49_900,
      totalPaise: 100,
    });
    expect(priceOrder(50_000, 50_000).totalPaise).toBe(0);
    expect(priceOrder(50_000, 0).totalPaise).toBe(50_000);
  });
});
