import { describe, expect, it } from 'vitest';
import { PaymentGatewayError } from './payment-gateway.js';
import { RazorpayGateway } from './razorpay-gateway.js';
import { checkoutSignature, hmacHex } from './razorpay-signatures.js';
import { WebhookSignatureError } from '../video/video-provider.js';

const CONFIG = {
  keyId: 'rzp_test_AbCdEf123',
  keySecret: 'very-secret-key-value',
  webhookSecret: 'very-secret-webhook-value',
};

interface Captured {
  url: string;
  init: RequestInit;
}

function fakeFetch(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Captured[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init: init ?? {} });
    return respond(url, init ?? {});
  }) as typeof fetch;
  return { fn, calls };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const PAYMENT = {
  id: 'pay_29QQoUBi66xm2f',
  entity: 'payment',
  amount: 49_900,
  currency: 'INR',
  status: 'captured',
  order_id: 'order_9A33XWu170gUtm',
  method: 'upi',
  amount_refunded: 0,
  captured: true,
  error_code: null,
  error_description: null,
};

describe('RazorpayGateway requests', () => {
  it('creates an order with Basic auth and the documented body', async () => {
    const { fn, calls } = fakeFetch(() =>
      json(200, { id: 'order_9A33XWu170gUtm', amount: 49_900, currency: 'INR', status: 'created' }),
    );
    const gateway = new RazorpayGateway(CONFIG, fn);
    const order = await gateway.createOrder({
      amountPaise: 49_900,
      currency: 'INR',
      receipt: 'ORD-2026-ABCD1234',
      notes: { orderId: 'x' },
    });
    expect(order).toEqual({
      id: 'order_9A33XWu170gUtm',
      amountPaise: 49_900,
      currency: 'INR',
      status: 'created',
    });
    const call = calls[0]!;
    expect(call.url).toBe('https://api.razorpay.com/v1/orders');
    expect(call.init.method).toBe('POST');
    const headers = call.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(
      `Basic ${Buffer.from(`${CONFIG.keyId}:${CONFIG.keySecret}`).toString('base64')}`,
    );
    expect(headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(call.init.body as string)).toEqual({
      amount: 49_900,
      currency: 'INR',
      receipt: 'ORD-2026-ABCD1234',
      notes: { orderId: 'x' },
    });
  });

  it('refuses an order whose amount differs from the request', async () => {
    const { fn } = fakeFetch(() =>
      json(200, { id: 'order_9A33XWu170gUtm', amount: 1, currency: 'INR', status: 'created' }),
    );
    await expect(
      new RazorpayGateway(CONFIG, fn).createOrder({
        amountPaise: 49_900,
        currency: 'INR',
        receipt: 'r',
        notes: {},
      }),
    ).rejects.toBeInstanceOf(PaymentGatewayError);
  });

  it('fetches and maps a payment', async () => {
    const { fn, calls } = fakeFetch(() => json(200, PAYMENT));
    const payment = await new RazorpayGateway(CONFIG, fn).fetchPayment(PAYMENT.id);
    expect(calls[0]!.url).toBe(`https://api.razorpay.com/v1/payments/${PAYMENT.id}`);
    expect(calls[0]!.init.method).toBe('GET');
    expect(payment).toEqual({
      id: PAYMENT.id,
      orderId: PAYMENT.order_id,
      amountPaise: 49_900,
      currency: 'INR',
      status: 'captured',
      captured: true,
      amountRefundedPaise: 0,
      method: 'upi',
      errorCode: null,
      errorDescription: null,
    });
  });

  it("reads Razorpay's captured flag on refunded payments", async () => {
    for (const captured of [true, false]) {
      const entity = { ...PAYMENT, status: 'refunded', amount_refunded: 49_900, captured };
      const { fn } = fakeFetch(() => json(200, entity));
      const payment = await new RazorpayGateway(CONFIG, fn).fetchPayment(PAYMENT.id);
      expect(payment).toMatchObject({ status: 'refunded', captured });
    }
  });

  it('treats an unknown payment id as missing', async () => {
    const { fn } = fakeFetch(() =>
      json(400, {
        error: { code: 'BAD_REQUEST_ERROR', description: 'The id provided does not exist' },
      }),
    );
    expect(await new RazorpayGateway(CONFIG, fn).fetchPayment('pay_unknown1')).toBeNull();
  });

  it('lists an order’s payments', async () => {
    const { fn, calls } = fakeFetch(() =>
      json(200, { entity: 'collection', count: 2, items: [PAYMENT, { bogus: true }] }),
    );
    const list = await new RazorpayGateway(CONFIG, fn).fetchOrderPayments(PAYMENT.order_id);
    expect(calls[0]!.url).toBe(
      `https://api.razorpay.com/v1/orders/${PAYMENT.order_id}/payments?count=100`,
    );
    expect(list.map((p) => p.id)).toEqual([PAYMENT.id]);
  });

  it('creates a refund with the receipt as idempotency key', async () => {
    const { fn, calls } = fakeFetch(() =>
      json(200, {
        id: 'rfnd_FP8QHiV938haTz',
        entity: 'refund',
        amount: 10_000,
        payment_id: PAYMENT.id,
        receipt: 'refund-row-id',
        status: 'pending',
      }),
    );
    const refund = await new RazorpayGateway(CONFIG, fn).createRefund({
      gatewayPaymentId: PAYMENT.id,
      amountPaise: 10_000,
      receipt: 'refund-row-id',
      notes: { reason: 'asked' },
    });
    expect(calls[0]!.url).toBe(`https://api.razorpay.com/v1/payments/${PAYMENT.id}/refund`);
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      amount: 10_000,
      receipt: 'refund-row-id',
      notes: { reason: 'asked' },
    });
    expect(refund).toEqual({
      id: 'rfnd_FP8QHiV938haTz',
      paymentId: PAYMENT.id,
      amountPaise: 10_000,
      status: 'pending',
      receipt: 'refund-row-id',
    });
  });
});

describe('RazorpayGateway error mapping', () => {
  it('reports a 4xx as a definite refusal without leaking secrets', async () => {
    const { fn } = fakeFetch(() =>
      json(400, {
        error: {
          code: 'BAD_REQUEST_ERROR',
          description: `The refund amount provided is greater than amount captured ${CONFIG.keySecret}`,
        },
      }),
    );
    const err = await new RazorpayGateway(CONFIG, fn)
      .createRefund({ gatewayPaymentId: PAYMENT.id, amountPaise: 1, receipt: 'r', notes: {} })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PaymentGatewayError);
    const gatewayError = err as PaymentGatewayError;
    expect(gatewayError.rejected).toBe(true);
    expect(gatewayError.httpStatus).toBe(400);
    expect(gatewayError.gatewayCode).toBe('BAD_REQUEST_ERROR');
    expect(gatewayError.message).toContain('greater than amount captured');
    expect(gatewayError.message).not.toContain(CONFIG.keySecret);
  });

  it('reports 5xx, 429 and network failures as unknown outcomes', async () => {
    for (const status of [500, 502, 429]) {
      const { fn } = fakeFetch(() => json(status, { error: { code: 'SERVER_ERROR' } }));
      const err = (await new RazorpayGateway(CONFIG, fn)
        .fetchOrderPayments('order_x1')
        .catch((e: unknown) => e)) as PaymentGatewayError;
      expect(err).toBeInstanceOf(PaymentGatewayError);
      expect(err.rejected).toBe(false);
    }
    const { fn } = fakeFetch(() => {
      throw new TypeError(`fetch failed for ${CONFIG.keySecret}`);
    });
    const err = (await new RazorpayGateway(CONFIG, fn)
      .fetchPayment(PAYMENT.id)
      .catch((e: unknown) => e)) as PaymentGatewayError;
    expect(err).toBeInstanceOf(PaymentGatewayError);
    expect(err.rejected).toBe(false);
    expect(err.message).not.toContain(CONFIG.keySecret);
    expect(err.message).not.toContain(CONFIG.keyId);
  });
});

describe('RazorpayGateway signatures', () => {
  const gateway = new RazorpayGateway(CONFIG, () => {
    throw new Error('no network');
  });

  it('verifies the Checkout signature over order_id|payment_id', () => {
    const signature = hmacHex(CONFIG.keySecret, `${PAYMENT.order_id}|${PAYMENT.id}`);
    expect(signature).toBe(checkoutSignature(CONFIG.keySecret, PAYMENT.order_id, PAYMENT.id));
    expect(gateway.verifyCheckoutSignature(PAYMENT.order_id, PAYMENT.id, signature)).toBe(true);
    expect(
      gateway.verifyCheckoutSignature(PAYMENT.order_id, PAYMENT.id, signature.toUpperCase()),
    ).toBe(true);
    expect(gateway.verifyCheckoutSignature('order_other', PAYMENT.id, signature)).toBe(false);
    expect(gateway.verifyCheckoutSignature(PAYMENT.order_id, PAYMENT.id, 'nope')).toBe(false);
    const wrongKey = hmacHex('another-secret', `${PAYMENT.order_id}|${PAYMENT.id}`);
    expect(gateway.verifyCheckoutSignature(PAYMENT.order_id, PAYMENT.id, wrongKey)).toBe(false);
  });

  it('verifies webhooks over the raw body and reads the event id header', () => {
    const raw = Buffer.from(
      JSON.stringify({
        entity: 'event',
        event: 'payment.captured',
        contains: ['payment'],
        payload: { payment: { entity: PAYMENT } },
      }),
    );
    const signature = hmacHex(CONFIG.webhookSecret, raw);
    const event = gateway.verifyWebhook(raw, signature, 'evt_123');
    expect(event).toMatchObject({ eventId: 'evt_123', event: 'payment.captured', refund: null });
    expect(event.payment?.id).toBe(PAYMENT.id);
    // Same JSON, different bytes → the signature no longer matches.
    const reformatted = Buffer.from(JSON.stringify(JSON.parse(raw.toString()), null, 2));
    expect(() => gateway.verifyWebhook(reformatted, signature, 'evt_123')).toThrow(
      WebhookSignatureError,
    );
    expect(() => gateway.verifyWebhook(raw, undefined, 'evt_123')).toThrow(WebhookSignatureError);
    // Missing event id header → a stable hash of the body.
    expect(gateway.verifyWebhook(raw, signature, undefined).eventId).toMatch(
      /^sha256:[a-f0-9]{64}$/,
    );
  });
});
