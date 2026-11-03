import { describe, expect, it } from 'vitest';
import {
  couponCodeSchema,
  couponProblems,
  createCouponRequestSchema,
  updateCouponRequestSchema,
} from './coupons.js';
import {
  adminOrderListQuerySchema,
  checkoutRequestSchema,
  createRefundRequestSchema,
  verifyPaymentRequestSchema,
} from './payments.js';

const ID = '0190a0b0-0000-7000-8000-000000000000';

describe('couponCodeSchema', () => {
  it('normalises case and whitespace', () => {
    expect(couponCodeSchema.parse('  welcome10 ')).toBe('WELCOME10');
  });
  it.each(['ab', 'has space', 'semi;colon', 'x'.repeat(41), '=CMD()'])('rejects %j', (code) => {
    expect(couponCodeSchema.safeParse(code).success).toBe(false);
  });
});

describe('createCouponRequestSchema', () => {
  it('applies defaults', () => {
    expect(
      createCouponRequestSchema.parse({ code: 'save10', type: 'PERCENT', percentOff: 10 }),
    ).toMatchObject({
      code: 'SAVE10',
      amountOffPaise: null,
      perUserLimit: 1,
      appliesToAllCourses: true,
      courseIds: [],
      isActive: true,
    });
  });
  it('requires the value that matches the type', () => {
    expect(createCouponRequestSchema.safeParse({ code: 'AAA', type: 'PERCENT' }).success).toBe(
      false,
    );
    expect(
      createCouponRequestSchema.safeParse({ code: 'AAA', type: 'FIXED', percentOff: 10 }).success,
    ).toBe(false);
    expect(
      createCouponRequestSchema.safeParse({ code: 'AAA', type: 'FIXED', amountOffPaise: 5000 })
        .success,
    ).toBe(true);
  });
  it('rejects a percentage over 100 and an end before the start', () => {
    expect(
      createCouponRequestSchema.safeParse({ code: 'AAA', type: 'PERCENT', percentOff: 101 })
        .success,
    ).toBe(false);
    expect(
      couponProblems({
        type: 'PERCENT',
        percentOff: 5,
        startsAt: '2027-01-02T00:00:00Z',
        expiresAt: '2027-01-01T00:00:00Z',
      }),
    ).toEqual([{ path: 'expiresAt', message: 'The end must be after the start' }]);
  });
  it('needs courses for a course-limited coupon', () => {
    expect(
      createCouponRequestSchema.safeParse({
        code: 'AAA',
        type: 'PERCENT',
        percentOff: 5,
        appliesToAllCourses: false,
      }).success,
    ).toBe(false);
  });
  it('rejects an empty update', () => {
    expect(updateCouponRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe('checkout requests never carry amounts', () => {
  it('rejects unknown fields such as a price', () => {
    expect(checkoutRequestSchema.safeParse({ courseId: ID, amountPaise: 1 }).success).toBe(false);
    expect(checkoutRequestSchema.safeParse({ courseId: ID, totalPaise: 1 }).success).toBe(false);
  });
  it('treats an empty coupon as none', () => {
    expect(checkoutRequestSchema.parse({ courseId: ID, couponCode: '' })).toEqual({
      courseId: ID,
      couponCode: undefined,
    });
    expect(checkoutRequestSchema.parse({ courseId: ID, couponCode: 'save10' }).couponCode).toBe(
      'SAVE10',
    );
  });
});

describe('verifyPaymentRequestSchema', () => {
  const valid = {
    orderId: ID,
    razorpay_order_id: 'order_ABC123',
    razorpay_payment_id: 'pay_XYZ789',
    razorpay_signature: 'a'.repeat(64),
  };
  it('accepts the Checkout.js handler fields', () => {
    expect(verifyPaymentRequestSchema.safeParse(valid).success).toBe(true);
  });
  it('rejects malformed ids and signatures', () => {
    expect(
      verifyPaymentRequestSchema.safeParse({ ...valid, razorpay_order_id: 'pay_X' }).success,
    ).toBe(false);
    expect(
      verifyPaymentRequestSchema.safeParse({ ...valid, razorpay_signature: 'zz' }).success,
    ).toBe(false);
  });
});

describe('admin schemas', () => {
  it('validates refund requests', () => {
    expect(
      createRefundRequestSchema.safeParse({
        amountPaise: 100,
        reason: 'Customer asked',
        idempotencyKey: 'refund-0001',
      }).success,
    ).toBe(true);
    expect(
      createRefundRequestSchema.safeParse({
        amountPaise: 0,
        reason: 'Customer asked',
        idempotencyKey: 'refund-0001',
      }).success,
    ).toBe(false);
    expect(
      createRefundRequestSchema.safeParse({ amountPaise: 1, reason: 'Customer asked' }).success,
    ).toBe(false);
  });
  it('validates order filters', () => {
    expect(adminOrderListQuerySchema.parse({ status: 'PAID' })).toMatchObject({ page: 1 });
    expect(adminOrderListQuerySchema.safeParse({ from: 'yesterday' }).success).toBe(false);
  });
});
