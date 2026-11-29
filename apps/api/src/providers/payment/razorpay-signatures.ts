import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { WebhookSignatureError } from '../video/video-provider.js';
import type {
  GatewayPayment,
  GatewayPaymentStatus,
  GatewayRefund,
  GatewayRefundStatus,
  VerifiedPaymentWebhook,
} from './payment-gateway.js';

// Razorpay signatures and payloads, checked against razorpay.com/docs on 2026-11-01:
// - Checkout signature (payments/payment-gateway/web-integration/standard/integration-steps):
//   razorpay_signature = hex(HMAC-SHA256(key_secret, `${order_id}|${razorpay_payment_id}`)),
//   where order_id is the one *our server* stored — "Do not use the razorpay_order_id returned
//   by Checkout".
// - Webhooks (webhooks/validate-test): `X-Razorpay-Signature` = hex(HMAC-SHA256(webhook_secret,
//   raw request body)); the body must not be parsed and re-serialised first. `x-razorpay-event-id`
//   is unique per event and identifies duplicate deliveries.
// - Payloads (webhooks/payloads/payments, …/refunds): `{ entity: "event", account_id, event,
//   contains, payload: { payment: { entity }, refund: { entity }, order: { entity } },
//   created_at }`. refund.processed / refund.failed carry both the refund and the payment.

const HEX_SHA256 = /^[a-f0-9]{64}$/i;

export function hmacHex(secret: string, message: string | Buffer): string {
  return createHmac('sha256', secret).update(message).digest('hex');
}

/** Constant-time comparison of a hex HMAC with the expected one. */
export function hexSignatureMatches(expectedHex: string, given: string | undefined): boolean {
  if (!given || !HEX_SHA256.test(given)) return false;
  return timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(given.toLowerCase(), 'hex'));
}

export function checkoutSignature(keySecret: string, orderId: string, paymentId: string): string {
  return hmacHex(keySecret, `${orderId}|${paymentId}`);
}

export function verifyCheckoutSignature(
  keySecret: string,
  orderId: string,
  paymentId: string,
  signature: string,
): boolean {
  return hexSignatureMatches(checkoutSignature(keySecret, orderId, paymentId), signature);
}

export function webhookSignature(webhookSecret: string, rawBody: Buffer): string {
  return hmacHex(webhookSecret, rawBody);
}

// ─────────────── Entity parsing (gateway JSON → our types) ───────────────

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown, max = 255): string | null =>
  typeof value === 'string' && value.length > 0 ? value.slice(0, max) : null;
const int = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

const PAYMENT_STATUSES: ReadonlySet<string> = new Set<GatewayPaymentStatus>([
  'created',
  'authorized',
  'captured',
  'refunded',
  'failed',
]);
const REFUND_STATUSES: ReadonlySet<string> = new Set<GatewayRefundStatus>([
  'pending',
  'processed',
  'failed',
]);
const ID = /^[A-Za-z0-9_]{1,64}$/;

/** A Razorpay payment entity, or null if it lacks the fields we rely on. */
export function parsePaymentEntity(value: unknown): GatewayPayment | null {
  if (!isObject(value)) return null;
  const id = str(value.id, 64);
  const amount = int(value.amount);
  const currency = str(value.currency, 3);
  const status = typeof value.status === 'string' ? value.status : '';
  if (!id || !ID.test(id) || amount === null || !currency || !PAYMENT_STATUSES.has(status)) {
    return null;
  }
  const orderId = str(value.order_id, 64);
  return {
    id,
    orderId: orderId && ID.test(orderId) ? orderId : null,
    amountPaise: amount,
    currency: currency.toUpperCase(),
    status: status as GatewayPaymentStatus,
    // Missing on a `refunded` payment counts as not captured: no access without proof of money.
    captured: value.captured === true || status === 'captured',
    amountRefundedPaise: int(value.amount_refunded) ?? 0,
    method: str(value.method, 30),
    errorCode: str(value.error_code, 100),
    errorDescription: str(value.error_description, 255),
  };
}

/** A Razorpay refund entity, or null if it lacks the fields we rely on. */
export function parseRefundEntity(value: unknown): GatewayRefund | null {
  if (!isObject(value)) return null;
  const id = str(value.id, 64);
  const paymentId = str(value.payment_id, 64);
  const amount = int(value.amount);
  const status = typeof value.status === 'string' ? value.status : '';
  if (!id || !ID.test(id) || !paymentId || amount === null || !REFUND_STATUSES.has(status)) {
    return null;
  }
  return {
    id,
    paymentId,
    amountPaise: amount,
    status: status as GatewayRefundStatus,
    receipt: str(value.receipt, 64),
  };
}

function entityAt(payload: Json, key: string): unknown {
  const wrapper = payload[key];
  return isObject(wrapper) ? wrapper.entity : undefined;
}

const EVENT_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

/**
 * Verifies a Razorpay webhook and extracts what we act on. Throws WebhookSignatureError for a
 * missing/wrong signature or a body that is not a Razorpay event.
 */
export function verifyRazorpayWebhook(
  webhookSecret: string,
  rawBody: Buffer,
  signatureHeader: string | undefined,
  eventIdHeader: string | undefined,
): VerifiedPaymentWebhook {
  if (!hexSignatureMatches(webhookSignature(webhookSecret, rawBody), signatureHeader?.trim())) {
    throw new WebhookSignatureError('signature mismatch');
  }
  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new WebhookSignatureError('body is not JSON');
  }
  if (!isObject(body) || typeof body.event !== 'string' || !isObject(body.payload)) {
    throw new WebhookSignatureError('body is not a Razorpay event');
  }
  const headerId = eventIdHeader?.trim();
  const eventId =
    headerId && EVENT_ID.test(headerId)
      ? headerId
      : `sha256:${createHash('sha256').update(rawBody).digest('hex')}`;
  return {
    eventId,
    event: body.event.slice(0, 80),
    payment: parsePaymentEntity(entityAt(body.payload, 'payment')),
    refund: parseRefundEntity(entityAt(body.payload, 'refund')),
  };
}
