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
  parsePaymentEntity,
  parseRefundEntity,
  verifyCheckoutSignature,
  verifyRazorpayWebhook,
} from './razorpay-signatures.js';

// Razorpay REST API (docs/ARCHITECTURE.md §6), called with `fetch` — no SDK dependency. Checked
// against razorpay.com/docs/api on 2026-11-01:
// - Auth: HTTP Basic with key_id:key_secret; JSON bodies.
// - Orders: POST /v1/orders { amount (paise, ≥ 100 for INR), currency, receipt (≤ 40 chars,
//   unique), notes (≤ 15 pairs, ≤ 256 chars) } → { id: "order_…", amount, currency, status:
//   created|attempted|paid }. A failed attempt may be retried on the same order in Checkout.
//   GET /v1/orders/{id}/payments → { entity: "collection", count, items: [payment] }.
// - Payments: GET /v1/payments/{id} → { id, amount, currency, status: created|authorized|
//   captured|refunded|failed, order_id, method, amount_refunded, error_code, error_description }.
//   An unknown id answers 400 BAD_REQUEST_ERROR "The id provided does not exist".
//   Payments are auto-captured by default (Dashboard → Payment Capture); uncaptured authorized
//   payments are auto-refunded by Razorpay (default ≤ 3 days).
// - Refunds: POST /v1/payments/{id}/refund { amount, receipt, notes } → { id: "rfnd_…",
//   payment_id, amount, status: pending|processed|failed, receipt }. Only captured payments can
//   be refunded; a repeated receipt is refused ("Duplicate receipt found"), which makes the
//   receipt our idempotency key. GET /v1/payments/{id}/refunds lists a payment's refunds.
// - Errors: { error: { code, description, source, step, reason, field } } with 4xx/5xx status.

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}

const API_BASE = 'https://api.razorpay.com/v1';
const REQUEST_TIMEOUT_MS = 15_000;
const ORDER_PAYMENTS_LIMIT = 100;

interface RazorpayErrorBody {
  error?: { code?: unknown; description?: unknown };
}

export class RazorpayGateway implements PaymentGateway {
  readonly name = 'razorpay';
  readonly keyId: string;
  private readonly authHeader: string;

  constructor(
    private readonly config: RazorpayConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.keyId = config.keyId;
    this.authHeader = `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64')}`;
  }

  /** Keeps credentials out of anything that may be logged or shown. */
  private scrub(text: string): string {
    let out = text;
    for (const secret of [this.config.keySecret, this.config.webhookSecret, this.authHeader]) {
      if (secret) out = out.split(secret).join('[redacted]');
    }
    return out.slice(0, 300);
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    action: string,
    body?: object,
  ): Promise<{ status: number; json: unknown }> {
    let res: Response;
    try {
      res = await this.fetchFn(`${API_BASE}${path}`, {
        method,
        headers: {
          Authorization: this.authHeader,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throw new PaymentGatewayError(
        `Razorpay could not be reached (${action})`,
        false,
        null,
        null,
        {
          cause: err,
        },
      );
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      if (res.ok) {
        throw new PaymentGatewayError(
          `Razorpay returned invalid JSON (${action})`,
          false,
          res.status,
        );
      }
    }
    if (!res.ok) {
      const error = (json as RazorpayErrorBody | null)?.error;
      const code = typeof error?.code === 'string' ? error.code.slice(0, 60) : null;
      const description =
        typeof error?.description === 'string' ? this.scrub(error.description) : null;
      throw new PaymentGatewayError(
        `Razorpay refused ${action} (HTTP ${res.status}${code ? ` ${code}` : ''})${
          description ? `: ${description}` : ''
        }`,
        // 4xx: Razorpay looked at the request and turned it down (nothing happened). 5xx and
        // 429: unknown or temporary.
        res.status >= 400 && res.status < 500 && res.status !== 429,
        res.status,
        code,
      );
    }
    return { status: res.status, json };
  }

  async createOrder(input: CreateGatewayOrderInput): Promise<GatewayOrder> {
    const { json } = await this.request('POST', '/orders', 'the order', {
      amount: input.amountPaise,
      currency: input.currency,
      receipt: input.receipt,
      notes: input.notes,
    });
    const order = json as { id?: unknown; amount?: unknown; currency?: unknown; status?: unknown };
    if (
      typeof order.id !== 'string' ||
      !/^order_[A-Za-z0-9]+$/.test(order.id) ||
      order.amount !== input.amountPaise ||
      order.currency !== input.currency
    ) {
      throw new PaymentGatewayError('Razorpay returned an unexpected order', false);
    }
    return {
      id: order.id,
      amountPaise: input.amountPaise,
      currency: input.currency,
      status: typeof order.status === 'string' ? order.status : 'created',
    };
  }

  async fetchPayment(gatewayPaymentId: string): Promise<GatewayPayment | null> {
    try {
      const { json } = await this.request(
        'GET',
        `/payments/${encodeURIComponent(gatewayPaymentId)}`,
        'the payment lookup',
      );
      const payment = parsePaymentEntity(json);
      if (!payment) throw new PaymentGatewayError('Razorpay returned an unexpected payment', false);
      return payment;
    } catch (err) {
      if (
        err instanceof PaymentGatewayError &&
        (err.httpStatus === 404 || (err.httpStatus === 400 && /does not exist/i.test(err.message)))
      ) {
        return null;
      }
      throw err;
    }
  }

  async fetchOrderPayments(gatewayOrderId: string): Promise<GatewayPayment[]> {
    const { json } = await this.request(
      'GET',
      `/orders/${encodeURIComponent(gatewayOrderId)}/payments?count=${ORDER_PAYMENTS_LIMIT}`,
      'the order payments lookup',
    );
    const items = (json as { items?: unknown } | null)?.items;
    if (!Array.isArray(items)) {
      throw new PaymentGatewayError('Razorpay returned an unexpected payment list', false);
    }
    return items.map(parsePaymentEntity).filter((p): p is GatewayPayment => p !== null);
  }

  async createRefund(input: CreateGatewayRefundInput): Promise<GatewayRefund> {
    const { json } = await this.request(
      'POST',
      `/payments/${encodeURIComponent(input.gatewayPaymentId)}/refund`,
      'the refund',
      { amount: input.amountPaise, receipt: input.receipt, notes: input.notes },
    );
    const refund = parseRefundEntity(json);
    if (!refund) throw new PaymentGatewayError('Razorpay returned an unexpected refund', false);
    return refund;
  }

  async fetchRefunds(gatewayPaymentId: string): Promise<GatewayRefund[]> {
    const { json } = await this.request(
      'GET',
      `/payments/${encodeURIComponent(gatewayPaymentId)}/refunds?count=100`,
      'the refund lookup',
    );
    const items = (json as { items?: unknown } | null)?.items;
    if (!Array.isArray(items)) {
      throw new PaymentGatewayError('Razorpay returned an unexpected refund list', false);
    }
    return items.map(parseRefundEntity).filter((r): r is GatewayRefund => r !== null);
  }

  verifyCheckoutSignature(gatewayOrderId: string, gatewayPaymentId: string, signature: string) {
    return verifyCheckoutSignature(
      this.config.keySecret,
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
      this.config.webhookSecret,
      rawBody,
      signatureHeader,
      eventIdHeader,
    );
  }
}
