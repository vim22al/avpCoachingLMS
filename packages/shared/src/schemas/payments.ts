import { z } from 'zod';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '../constants/enums.js';
import type { PaginationMeta } from './pagination.js';
import { paginationQuerySchema } from './pagination.js';
import { couponCodeSchema, REDEMPTION_STATUSES } from './coupons.js';
import { idSchema } from './courses.js';

// Checkout, orders, payments and refunds (docs/API.md §6 and §8, ARCHITECTURE.md §6). Amounts
// are integer paise and are only ever computed by the server: no request here carries a price.

export const REFUND_STATUSES = ['PENDING', 'PROCESSED', 'FAILED'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

/** The smallest amount the gateway accepts for INR (Razorpay: 100 paise = ₹1). */
export const MIN_GATEWAY_AMOUNT_PAISE = 100;

/** An empty coupon field means "no coupon". */
const optionalCouponCode = z
  .union([couponCodeSchema, z.literal('').transform(() => undefined)])
  .optional()
  .nullable()
  .transform((value) => value ?? undefined);

// ─────────────── Student checkout ───────────────

/** POST /checkout/quote and POST /checkout/orders. Unknown fields (e.g. an amount) → 400. */
export const checkoutRequestSchema = z
  .object({
    courseId: idSchema,
    couponCode: optionalCouponCode,
  })
  .strict();
export type CheckoutRequest = z.input<typeof checkoutRequestSchema>;

export const appliedCouponSchema = z.object({
  code: z.string(),
  type: z.enum(['PERCENT', 'FIXED']),
  percentOff: z.number().int().nullable(),
  discountPaise: z.number().int(),
});
export type AppliedCoupon = z.infer<typeof appliedCouponSchema>;

/** POST /checkout/quote — the price the order would have (nothing is reserved). */
export const checkoutQuoteSchema = z.object({
  courseId: z.string(),
  courseTitle: z.string(),
  /** The course's price before coupons (its sale price when it has one). */
  subtotalPaise: z.number().int(),
  discountPaise: z.number().int(),
  totalPaise: z.number().int(),
  currency: z.string(),
  couponApplied: appliedCouponSchema.nullable(),
});
export type CheckoutQuote = z.infer<typeof checkoutQuoteSchema>;

/**
 * Options for Razorpay Checkout.js (`new Razorpay({ key: keyId, order_id: orderId, amount,
 * currency, name, description, prefill })`). The key id is the only gateway value the browser
 * receives. `gateway: 'mock'` (development/test only) means there is no Checkout.js: the page
 * calls POST /checkout/mock-pay instead.
 */
export const razorpayCheckoutOptionsSchema = z.object({
  gateway: z.enum(['razorpay', 'mock']),
  keyId: z.string(),
  /** The gateway's order id (`order_…`), passed to Checkout.js as `order_id`. */
  orderId: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  /** Business name shown in the payment form. */
  name: z.string(),
  description: z.string(),
  prefill: z.object({ name: z.string(), email: z.string(), contact: z.string().optional() }),
  notes: z.record(z.string(), z.string()),
});
export type RazorpayCheckoutOptions = z.infer<typeof razorpayCheckoutOptionsSchema>;

/** POST /checkout/orders → 201. `razorpay` is null when nothing is due (100 % coupon). */
export const createOrderResponseSchema = z.object({
  orderId: z.string(),
  orderNumber: z.string(),
  status: z.enum(ORDER_STATUSES),
  subtotalPaise: z.number().int(),
  discountPaise: z.number().int(),
  totalPaise: z.number().int(),
  currency: z.string(),
  razorpay: razorpayCheckoutOptionsSchema.nullable(),
});
export type CreateOrderResponse = z.infer<typeof createOrderResponseSchema>;

const gatewayIdSchema = (prefix: string) =>
  z
    .string()
    .trim()
    .min(prefix.length + 1)
    .max(64)
    .regex(new RegExp(`^${prefix}[A-Za-z0-9]+$`), 'Invalid id');

/** POST /checkout/verify — exactly what the Checkout.js success handler returns, plus our id. */
export const verifyPaymentRequestSchema = z
  .object({
    orderId: idSchema,
    razorpay_order_id: gatewayIdSchema('order_'),
    razorpay_payment_id: gatewayIdSchema('pay_'),
    razorpay_signature: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{64}$/i, 'Invalid signature'),
  })
  .strict();
export type VerifyPaymentRequest = z.infer<typeof verifyPaymentRequestSchema>;

export const verifyPaymentResponseSchema = z.object({ orderStatus: z.enum(ORDER_STATUSES) });
export type VerifyPaymentResponse = z.infer<typeof verifyPaymentResponseSchema>;

/** GET /checkout/orders/:orderId — polled by the success page until `status` is PAID. */
export const checkoutOrderSchema = z.object({
  id: z.string(),
  orderNumber: z.string(),
  status: z.enum(ORDER_STATUSES),
  courseId: z.string().nullable(),
  courseTitle: z.string().nullable(),
  /** The course's current slug (for links); always sent, optional for older clients. */
  courseSlug: z.string().nullable().optional(),
  subtotalPaise: z.number().int(),
  discountPaise: z.number().int(),
  totalPaise: z.number().int(),
  currency: z.string(),
  couponCode: z.string().nullable(),
  createdAt: z.string(),
  paidAt: z.string().nullable(),
  /** True once the student can open the course (an ACTIVE enrollment from this order). */
  enrolled: z.boolean(),
  /** The latest failed attempt's reason, for the failure page (gateway text, no secrets). */
  lastPaymentError: z.string().nullable(),
});
export type CheckoutOrder = z.infer<typeof checkoutOrderSchema>;

/**
 * POST /checkout/orders/:orderId/failure — what Checkout.js reported in `payment.failed`. Kept
 * for support only; it never changes the order (the gateway is asked instead).
 */
export const clientPaymentFailureSchema = z
  .object({
    code: z.string().trim().max(100).optional(),
    description: z.string().trim().max(255).optional(),
    source: z.string().trim().max(60).optional(),
    step: z.string().trim().max(60).optional(),
    reason: z.string().trim().max(100).optional(),
    paymentId: gatewayIdSchema('pay_').optional(),
  })
  .strict();
export type ClientPaymentFailure = z.infer<typeof clientPaymentFailureSchema>;

/** POST /checkout/mock-pay (MOCK GATEWAY ONLY — the route does not exist with Razorpay). */
export const mockPayRequestSchema = z
  .object({
    orderId: idSchema,
    outcome: z.enum(['success', 'failure']),
  })
  .strict();
export type MockPayRequest = z.infer<typeof mockPayRequestSchema>;

/** For `success`: what Checkout.js would hand the page, ready for POST /checkout/verify. */
export const mockPayResponseSchema = z.object({
  orderStatus: z.enum(ORDER_STATUSES),
  verify: z
    .object({
      orderId: z.string(),
      razorpay_order_id: z.string(),
      razorpay_payment_id: z.string(),
      razorpay_signature: z.string(),
    })
    .nullable(),
});
export type MockPayResponse = z.infer<typeof mockPayResponseSchema>;

// ─────────────── Admin: orders, payments, refunds ───────────────

const instantSchema = z.iso.datetime({ offset: true, message: 'Use an ISO date and time' });

/** GET /admin/orders and /admin/exports/orders.csv. `q`: order number, email or gateway id. */
export const adminOrderListQuerySchema = paginationQuerySchema
  .extend({
    q: z
      .string()
      .trim()
      .max(100)
      .optional()
      .transform((value) => value || undefined),
    status: z.enum(ORDER_STATUSES).optional(),
    /** Created at or after. */
    from: instantSchema.optional(),
    /** Created before. */
    to: instantSchema.optional(),
  })
  .strict();
export type AdminOrderListQuery = z.infer<typeof adminOrderListQuerySchema>;

/** The CSV export takes the same filters without paging. */
export const adminOrderExportQuerySchema = adminOrderListQuerySchema
  .omit({ page: true, pageSize: true })
  .strict();
export type AdminOrderExportQuery = z.infer<typeof adminOrderExportQuerySchema>;

const userRefSchema = z.object({ id: z.string(), name: z.string(), email: z.string() });

export const adminOrderListItemSchema = z.object({
  id: z.string(),
  orderNumber: z.string(),
  status: z.enum(ORDER_STATUSES),
  user: userRefSchema,
  courseTitles: z.array(z.string()),
  subtotalPaise: z.number().int(),
  discountPaise: z.number().int(),
  totalPaise: z.number().int(),
  currency: z.string(),
  couponCode: z.string().nullable(),
  gatewayOrderId: z.string().nullable(),
  createdAt: z.string(),
  paidAt: z.string().nullable(),
});
export type AdminOrderListItem = z.infer<typeof adminOrderListItemSchema>;

export interface AdminOrderListResponse {
  data: AdminOrderListItem[];
  meta: PaginationMeta;
}

export const adminRefundSchema = z.object({
  id: z.string(),
  paymentId: z.string(),
  gatewayRefundId: z.string().nullable(),
  amountPaise: z.number().int(),
  status: z.enum(REFUND_STATUSES),
  reason: z.string(),
  revokeEnrollment: z.boolean(),
  requestedBy: z.object({ id: z.string(), name: z.string() }),
  processedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminRefund = z.infer<typeof adminRefundSchema>;

export const adminPaymentSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  orderNumber: z.string(),
  user: userRefSchema,
  gateway: z.string(),
  gatewayPaymentId: z.string(),
  status: z.enum(PAYMENT_STATUSES),
  amountPaise: z.number().int(),
  amountRefundedPaise: z.number().int(),
  /** amount − refunded − pending refunds. */
  refundablePaise: z.number().int(),
  currency: z.string(),
  method: z.string().nullable(),
  errorCode: z.string().nullable(),
  errorDescription: z.string().nullable(),
  signatureVerifiedAt: z.string().nullable(),
  webhookConfirmedAt: z.string().nullable(),
  capturedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminPayment = z.infer<typeof adminPaymentSchema>;

/** GET /admin/payments */
export const adminPaymentListQuerySchema = paginationQuerySchema
  .extend({
    status: z.enum(PAYMENT_STATUSES).optional(),
    q: z
      .string()
      .trim()
      .max(100)
      .optional()
      .transform((value) => value || undefined),
  })
  .strict();
export type AdminPaymentListQuery = z.infer<typeof adminPaymentListQuerySchema>;

export interface AdminPaymentListResponse {
  data: AdminPayment[];
  meta: PaginationMeta;
}

/** GET /admin/orders/:orderId */
export const adminOrderDetailSchema = adminOrderListItemSchema.extend({
  items: z.array(
    z.object({
      courseId: z.string(),
      courseTitle: z.string(),
      unitPricePaise: z.number().int(),
      discountPaise: z.number().int(),
      finalPricePaise: z.number().int(),
    }),
  ),
  payments: z.array(adminPaymentSchema.extend({ refunds: z.array(adminRefundSchema) })),
  redemption: z
    .object({
      couponId: z.string(),
      code: z.string(),
      status: z.enum(REDEMPTION_STATUSES),
      discountPaise: z.number().int(),
    })
    .nullable(),
  enrollments: z.array(
    z.object({
      id: z.string(),
      courseId: z.string(),
      status: z.string(),
      enrolledAt: z.string(),
      revokedAt: z.string().nullable(),
    }),
  ),
});
export type AdminOrderDetail = z.infer<typeof adminOrderDetailSchema>;

export const ENROLLMENT_ACTIONS = ['REVOKE', 'KEEP'] as const;
export type EnrollmentAction = (typeof ENROLLMENT_ACTIONS)[number];

/** A client-chosen key that makes a refund request safe to repeat (one refund per key). */
export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8, 'Idempotency key is too short')
  .max(64, 'Idempotency key is too long')
  .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, digits, - and _ only');

/**
 * POST /admin/payments/:paymentId/refunds. `enrollmentAction` left out → revoke the purchase's
 * enrollment when the payment ends up fully refunded, keep it on a partial refund (D6).
 */
export const createRefundRequestSchema = z
  .object({
    amountPaise: z
      .number('Amount must be a number')
      .int('Amount must be whole paise')
      .min(1, 'Amount must be at least 1 paise'),
    reason: z.string().trim().min(3, 'Give a reason').max(255),
    enrollmentAction: z.enum(ENROLLMENT_ACTIONS).optional(),
    idempotencyKey: idempotencyKeySchema,
  })
  .strict();
export type CreateRefundRequest = z.infer<typeof createRefundRequestSchema>;

export const createRefundResponseSchema = z.object({
  refund: adminRefundSchema,
  payment: adminPaymentSchema,
});
export type CreateRefundResponse = z.infer<typeof createRefundResponseSchema>;
