import { randomBytes, randomUUID } from 'node:crypto';
import {
  PaymentGatewayError,
  type CreateGatewayOrderInput,
  type CreateGatewayRefundInput,
  type GatewayOrder,
  type GatewayPayment,
  type GatewayRefund,
  type PaymentGateway,
  type VerifiedPaymentWebhook,
} from './payment-gateway.js';
import {
  checkoutSignature,
  verifyCheckoutSignature,
  verifyRazorpayWebhook,
  webhookSignature,
} from './razorpay-signatures.js';

/** Secrets of the mock. Tests and the dev mock-pay route sign with them like Razorpay would. */
export const MOCK_RAZORPAY_KEY_ID = 'rzp_test_mockgateway';
export const MOCK_RAZORPAY_KEY_SECRET = 'mock-razorpay-key-secret';
export const MOCK_RAZORPAY_WEBHOOK_SECRET = 'mock-razorpay-webhook-secret';

const gatewayId = (prefix: string) =>
  `${prefix}_${randomBytes(9).toString('base64url').replace(/[-_]/g, 'x')}`;

interface MockOrder extends GatewayOrder {
  receipt: string;
  paymentIds: string[];
}

/**
 * DEVELOPMENT/TEST ONLY stand-in for Razorpay (production refuses PAYMENT_GATEWAY=mock). Keeps
 * orders, payments and refunds in memory and signs exactly like Razorpay (same HMAC code, test
 * secrets), so the real signature checks run in every test.
 */
export class MockPaymentGateway implements PaymentGateway {
  readonly name = 'mock';
  readonly keyId = MOCK_RAZORPAY_KEY_ID;
  readonly orders = new Map<string, MockOrder>();
  readonly payments = new Map<string, GatewayPayment>();
  readonly refunds = new Map<string, GatewayRefund>();
  /** When set, every call fails like an unreachable gateway. */
  failing = false;
  /** How the next refunds behave: stay pending, finish at once, be refused, or time out. */
  refundMode: 'pending' | 'processed' | 'reject' | 'unreachable' = 'pending';
  /** Number of calls per method, for tests. */
  readonly calls: Record<string, number> = {};

  private check(method: string): void {
    this.calls[method] = (this.calls[method] ?? 0) + 1;
    if (this.failing) throw new PaymentGatewayError('Mock gateway unreachable', false);
  }

  createOrder(input: CreateGatewayOrderInput): Promise<GatewayOrder> {
    this.check('createOrder');
    const order: MockOrder = {
      id: gatewayId('order'),
      amountPaise: input.amountPaise,
      currency: input.currency,
      status: 'created',
      receipt: input.receipt,
      paymentIds: [],
    };
    this.orders.set(order.id, order);
    return Promise.resolve({
      id: order.id,
      amountPaise: order.amountPaise,
      currency: order.currency,
      status: order.status,
    });
  }

  fetchPayment(gatewayPaymentId: string): Promise<GatewayPayment | null> {
    this.check('fetchPayment');
    const payment = this.payments.get(gatewayPaymentId);
    return Promise.resolve(payment ? { ...payment } : null);
  }

  fetchOrderPayments(gatewayOrderId: string): Promise<GatewayPayment[]> {
    this.check('fetchOrderPayments');
    const order = this.orders.get(gatewayOrderId);
    const list = (order?.paymentIds ?? [])
      .map((id) => this.payments.get(id))
      .filter((p): p is GatewayPayment => p !== undefined);
    return Promise.resolve(list.map((p) => ({ ...p })));
  }

  createRefund(input: CreateGatewayRefundInput): Promise<GatewayRefund> {
    this.check('createRefund');
    if (this.refundMode === 'unreachable') {
      return Promise.reject(new PaymentGatewayError('Mock gateway timed out', false));
    }
    const payment = this.payments.get(input.gatewayPaymentId);
    const duplicate = [...this.refunds.values()].some(
      (r) => r.paymentId === input.gatewayPaymentId && r.receipt === input.receipt,
    );
    if (this.refundMode === 'reject' || !payment || duplicate) {
      return Promise.reject(
        new PaymentGatewayError('Mock gateway refused the refund', true, 400, 'BAD_REQUEST_ERROR'),
      );
    }
    const refund: GatewayRefund = {
      id: gatewayId('rfnd'),
      paymentId: input.gatewayPaymentId,
      amountPaise: input.amountPaise,
      status: this.refundMode === 'processed' ? 'processed' : 'pending',
      receipt: input.receipt,
    };
    this.refunds.set(refund.id, refund);
    if (refund.status === 'processed') {
      payment.amountRefundedPaise += refund.amountPaise;
      if (payment.amountRefundedPaise >= payment.amountPaise) payment.status = 'refunded';
    }
    return Promise.resolve({ ...refund });
  }

  fetchRefunds(gatewayPaymentId: string): Promise<GatewayRefund[]> {
    this.check('fetchRefunds');
    return Promise.resolve(
      [...this.refunds.values()]
        .filter((r) => r.paymentId === gatewayPaymentId)
        .map((r) => ({ ...r })),
    );
  }

  verifyCheckoutSignature(gatewayOrderId: string, gatewayPaymentId: string, signature: string) {
    return verifyCheckoutSignature(
      MOCK_RAZORPAY_KEY_SECRET,
      gatewayOrderId,
      gatewayPaymentId,
      signature,
    );
  }

  verifyWebhook(
    rawBody: Buffer,
    signatureHeader: string | undefined,
    eventIdHeader: string | undefined,
  ): VerifiedPaymentWebhook {
    return verifyRazorpayWebhook(
      MOCK_RAZORPAY_WEBHOOK_SECRET,
      rawBody,
      signatureHeader,
      eventIdHeader,
    );
  }

  // ─────────────── Simulation hooks (tests and the dev mock-pay route) ───────────────

  /**
   * A payment attempt on a gateway order, as if the customer paid in Checkout. Defaults to a
   * captured payment of the order's amount. Returns the payment and Checkout's signature.
   */
  simulatePayment(
    gatewayOrderId: string,
    overrides: Partial<GatewayPayment> = {},
  ): { payment: GatewayPayment; signature: string } {
    const order = this.orders.get(gatewayOrderId);
    const payment: GatewayPayment = {
      id: gatewayId('pay'),
      orderId: gatewayOrderId,
      amountPaise: order?.amountPaise ?? 0,
      currency: order?.currency ?? 'INR',
      status: 'captured',
      captured: false,
      amountRefundedPaise: 0,
      method: 'upi',
      errorCode: null,
      errorDescription: null,
      ...overrides,
    };
    // A refunded payment counts as captured first unless the test says otherwise.
    if (overrides.captured === undefined) {
      payment.captured = payment.status === 'captured' || payment.status === 'refunded';
    }
    if (payment.status === 'failed') {
      payment.errorCode ??= 'BAD_REQUEST_ERROR';
      payment.errorDescription ??= 'Payment failed (mock)';
    }
    this.payments.set(payment.id, payment);
    order?.paymentIds.push(payment.id);
    if (order && payment.status === 'captured') order.status = 'paid';
    return {
      payment: { ...payment },
      signature: checkoutSignature(MOCK_RAZORPAY_KEY_SECRET, gatewayOrderId, payment.id),
    };
  }

  /**
   * Changes what the gateway reports for a payment (e.g. authorized → captured). Like Razorpay,
   * capturing sets `captured` for good, so authorized → refunded models an authorization the
   * gateway released without capture.
   */
  updatePayment(gatewayPaymentId: string, changes: Partial<GatewayPayment>): GatewayPayment {
    const payment = this.payments.get(gatewayPaymentId);
    if (!payment) throw new Error(`Unknown mock payment ${gatewayPaymentId}`);
    Object.assign(payment, changes);
    if (payment.status === 'captured') payment.captured = true;
    return { ...payment };
  }

  /** Changes what the gateway reports for a refund. */
  updateRefund(gatewayRefundId: string, changes: Partial<GatewayRefund>): GatewayRefund {
    const refund = this.refunds.get(gatewayRefundId);
    if (!refund) throw new Error(`Unknown mock refund ${gatewayRefundId}`);
    Object.assign(refund, changes);
    return { ...refund };
  }

  /** A signed webhook delivery, byte-for-byte as Razorpay would send it. */
  webhook(
    event: string,
    entities: { payment?: GatewayPayment; refund?: GatewayRefund },
    eventId = `evt_${randomUUID().replaceAll('-', '')}`,
  ): { rawBody: Buffer; signature: string; eventId: string } {
    const payload: Record<string, { entity: object }> = {};
    if (entities.payment) payload.payment = { entity: toPaymentEntity(entities.payment) };
    if (entities.refund) payload.refund = { entity: toRefundEntity(entities.refund) };
    const rawBody = Buffer.from(
      JSON.stringify({
        entity: 'event',
        account_id: 'acc_mock',
        event,
        contains: Object.keys(payload),
        payload,
        created_at: Math.floor(Date.now() / 1000),
      }),
    );
    return { rawBody, signature: webhookSignature(MOCK_RAZORPAY_WEBHOOK_SECRET, rawBody), eventId };
  }
}

/** Our payment type → Razorpay's JSON field names. */
export function toPaymentEntity(payment: GatewayPayment): object {
  return {
    id: payment.id,
    entity: 'payment',
    amount: payment.amountPaise,
    currency: payment.currency,
    status: payment.status,
    order_id: payment.orderId,
    method: payment.method,
    amount_refunded: payment.amountRefundedPaise,
    captured: payment.captured,
    error_code: payment.errorCode,
    error_description: payment.errorDescription,
  };
}

export function toRefundEntity(refund: GatewayRefund): object {
  return {
    id: refund.id,
    entity: 'refund',
    amount: refund.amountPaise,
    currency: 'INR',
    payment_id: refund.paymentId,
    receipt: refund.receipt,
    status: refund.status,
  };
}
