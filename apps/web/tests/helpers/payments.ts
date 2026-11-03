import type {
  AdminCoupon,
  AdminOrderDetail,
  AdminOrderListItem,
  AdminPayment,
  AdminRefund,
  CheckoutOrder,
  CheckoutQuote,
  CreateOrderResponse,
  RazorpayCheckoutOptions,
} from '@avp/shared';

// Fixtures shaped exactly like the shared payment and coupon schemas.

const NOW = '2026-11-01T09:00:00.000Z';
const USER = { id: 'user-student', name: 'Asha Student', email: 'asha@example.com' };

export function quote(overrides: Partial<CheckoutQuote> = {}): CheckoutQuote {
  return {
    courseId: 'course-1',
    courseTitle: 'Spoken English',
    subtotalPaise: 299900,
    discountPaise: 0,
    totalPaise: 299900,
    currency: 'INR',
    couponApplied: null,
    ...overrides,
  };
}

export function razorpayOptions(
  overrides: Partial<RazorpayCheckoutOptions> = {},
): RazorpayCheckoutOptions {
  return {
    gateway: 'razorpay',
    keyId: 'rzp_test_key123',
    orderId: 'order_Gw1',
    amount: 299900,
    currency: 'INR',
    name: 'AVP Learning',
    description: 'Spoken English',
    prefill: { name: USER.name, email: USER.email },
    notes: { orderNumber: 'ORD-2026-ABCD2345' },
    ...overrides,
  };
}

export function createdOrder(overrides: Partial<CreateOrderResponse> = {}): CreateOrderResponse {
  return {
    orderId: 'ord-1',
    orderNumber: 'ORD-2026-ABCD2345',
    status: 'PENDING',
    subtotalPaise: 299900,
    discountPaise: 0,
    totalPaise: 299900,
    currency: 'INR',
    razorpay: razorpayOptions(),
    ...overrides,
  };
}

export function checkoutOrder(overrides: Partial<CheckoutOrder> = {}): CheckoutOrder {
  return {
    id: 'ord-1',
    orderNumber: 'ORD-2026-ABCD2345',
    status: 'PENDING',
    courseId: 'course-1',
    courseTitle: 'Spoken English',
    subtotalPaise: 299900,
    discountPaise: 0,
    totalPaise: 299900,
    currency: 'INR',
    couponCode: null,
    createdAt: NOW,
    paidAt: null,
    enrolled: false,
    lastPaymentError: null,
    ...overrides,
  };
}

export function paidOrder(overrides: Partial<CheckoutOrder> = {}): CheckoutOrder {
  return checkoutOrder({ status: 'PAID', paidAt: NOW, enrolled: true, ...overrides });
}

export function adminOrderItem(overrides: Partial<AdminOrderListItem> = {}): AdminOrderListItem {
  return {
    id: 'ord-1',
    orderNumber: 'ORD-2026-ABCD2345',
    status: 'PAID',
    user: USER,
    courseTitles: ['Spoken English'],
    subtotalPaise: 299900,
    discountPaise: 0,
    totalPaise: 299900,
    currency: 'INR',
    couponCode: null,
    gatewayOrderId: 'order_Gw1',
    createdAt: NOW,
    paidAt: NOW,
    ...overrides,
  };
}

export function adminPayment(overrides: Partial<AdminPayment> = {}): AdminPayment {
  return {
    id: 'pay-1',
    orderId: 'ord-1',
    orderNumber: 'ORD-2026-ABCD2345',
    user: USER,
    gateway: 'razorpay',
    gatewayPaymentId: 'pay_Gw1',
    status: 'PAID',
    amountPaise: 299900,
    amountRefundedPaise: 0,
    refundablePaise: 299900,
    currency: 'INR',
    method: 'upi',
    errorCode: null,
    errorDescription: null,
    signatureVerifiedAt: NOW,
    webhookConfirmedAt: NOW,
    capturedAt: NOW,
    createdAt: NOW,
    ...overrides,
  };
}

export function adminRefund(overrides: Partial<AdminRefund> = {}): AdminRefund {
  return {
    id: 'ref-1',
    paymentId: 'pay-1',
    gatewayRefundId: 'rfnd_1',
    amountPaise: 100000,
    status: 'PROCESSED',
    reason: 'Asked within 7 days',
    revokeEnrollment: false,
    requestedBy: { id: 'user-admin', name: 'Ravi Admin' },
    processedAt: NOW,
    createdAt: NOW,
    ...overrides,
  };
}

export function adminOrderDetail(overrides: Partial<AdminOrderDetail> = {}): AdminOrderDetail {
  return {
    ...adminOrderItem(),
    items: [
      {
        courseId: 'course-1',
        courseTitle: 'Spoken English',
        unitPricePaise: 299900,
        discountPaise: 0,
        finalPricePaise: 299900,
      },
    ],
    payments: [{ ...adminPayment(), refunds: [] }],
    redemption: null,
    enrollments: [
      {
        id: 'enr-1',
        courseId: 'course-1',
        status: 'ACTIVE',
        enrolledAt: NOW,
        revokedAt: null,
      },
    ],
    ...overrides,
  };
}

export function adminCoupon(overrides: Partial<AdminCoupon> = {}): AdminCoupon {
  return {
    id: 'cpn-1',
    code: 'WELCOME10',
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
    courses: [],
    isActive: true,
    confirmedCount: 0,
    reservedCount: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}
