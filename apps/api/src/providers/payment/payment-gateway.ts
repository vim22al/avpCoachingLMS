// Payment gateway (docs/ARCHITECTURE.md §6–7): Razorpay in production, a mock in development
// and tests. Services only see these types, never Razorpay's own objects.

/** Razorpay payment states (payment entity `status`). */
export type GatewayPaymentStatus = 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
/** Razorpay refund states (refund entity `status`). */
export type GatewayRefundStatus = 'pending' | 'processed' | 'failed';

export interface GatewayOrder {
  /** `order_…` */
  id: string;
  amountPaise: number;
  currency: string;
  status: string;
}

export interface GatewayPayment {
  /** `pay_…` */
  id: string;
  /** The gateway order the payment belongs to (null if it was made without one). */
  orderId: string | null;
  amountPaise: number;
  currency: string;
  status: GatewayPaymentStatus;
  /**
   * Razorpay's `captured` flag: true once the money was captured, and it stays true after a
   * refund. A `refunded` payment without it is an authorization Razorpay released on its own
   * (e.g. authorized after the auto-capture window): no money was ever taken.
   */
  captured: boolean;
  amountRefundedPaise: number;
  method: string | null;
  errorCode: string | null;
  errorDescription: string | null;
}

export interface GatewayRefund {
  /** `rfnd_…` */
  id: string;
  paymentId: string;
  amountPaise: number;
  status: GatewayRefundStatus;
  /** What we sent as `receipt` (our Refund id), when the gateway echoes it. */
  receipt: string | null;
}

export interface CreateGatewayOrderInput {
  amountPaise: number;
  currency: string;
  /** Our order number (Razorpay: ≤ 40 characters, unique). */
  receipt: string;
  /** Razorpay: ≤ 15 pairs, ≤ 256 characters each. */
  notes: Record<string, string>;
}

export interface CreateGatewayRefundInput {
  gatewayPaymentId: string;
  amountPaise: number;
  /** Our Refund id; Razorpay refuses a second refund with the same receipt for a payment. */
  receipt: string;
  notes: Record<string, string>;
}

/** Webhook events this application acts on; anything else is recorded and ignored. */
export const HANDLED_WEBHOOK_EVENTS = [
  'payment.authorized',
  'payment.captured',
  'payment.failed',
  'order.paid',
  'refund.processed',
  'refund.failed',
] as const;

/** A webhook whose signature checked out, reduced to what the services use. */
export interface VerifiedPaymentWebhook {
  /** `x-razorpay-event-id` (or a hash of the body when the header is missing). */
  eventId: string;
  event: string;
  payment: GatewayPayment | null;
  refund: GatewayRefund | null;
}

export interface PaymentGateway {
  readonly name: 'razorpay' | 'mock';
  /** Public key id for Checkout.js — the only gateway value the browser receives. */
  readonly keyId: string;
  createOrder(input: CreateGatewayOrderInput): Promise<GatewayOrder>;
  /** Null when the gateway does not know the payment. */
  fetchPayment(gatewayPaymentId: string): Promise<GatewayPayment | null>;
  /** Every payment attempt made against a gateway order. */
  fetchOrderPayments(gatewayOrderId: string): Promise<GatewayPayment[]>;
  createRefund(input: CreateGatewayRefundInput): Promise<GatewayRefund>;
  /** Every refund of a payment (used to finish refunds whose create call had no answer). */
  fetchRefunds(gatewayPaymentId: string): Promise<GatewayRefund[]>;
  /** Constant-time check of the Checkout.js `razorpay_signature`. */
  verifyCheckoutSignature(
    gatewayOrderId: string,
    gatewayPaymentId: string,
    signature: string,
  ): boolean;
  /** Checks `X-Razorpay-Signature` over the raw body; throws WebhookSignatureError otherwise. */
  verifyWebhook(
    rawBody: Buffer,
    signatureHeader: string | undefined,
    eventIdHeader: string | undefined,
  ): VerifiedPaymentWebhook;
}

/**
 * The gateway failed, refused the request or could not be reached. The message never contains
 * credentials. `rejected` is true when the gateway answered with a definite 4xx refusal (the
 * request did not take effect); false when the outcome is unknown (network error, 5xx).
 */
export class PaymentGatewayError extends Error {
  constructor(
    message: string,
    readonly rejected: boolean,
    readonly httpStatus: number | null = null,
    readonly gatewayCode: string | null = null,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'PaymentGatewayError';
  }
}
