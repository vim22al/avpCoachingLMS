import type { ClientPaymentFailure, RazorpayCheckoutOptions } from '@avp/shared';
import { loadScript } from '../learning/player/load-script';

// Razorpay Checkout.js, loaded only when a student pays (docs/SECURITY.md §8/§10: the API's CSP
// allows checkout.razorpay.com). The browser receives the key id only — never the secret.

export const RAZORPAY_CHECKOUT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

/** What the Checkout.js success handler receives. */
export interface RazorpaySuccess {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

/** The `payment.failed` event's payload. */
export interface RazorpayFailureEvent {
  error?: {
    code?: string;
    description?: string;
    source?: string;
    step?: string;
    reason?: string;
    metadata?: { order_id?: string; payment_id?: string };
  };
}

export interface RazorpayInstance {
  open: () => void;
  close: () => void;
  on: (event: 'payment.failed', handler: (response: RazorpayFailureEvent) => void) => void;
}

export interface RazorpayOptions {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  prefill: { name: string; email: string; contact?: string };
  notes: Record<string, string>;
  theme?: { color?: string };
  handler: (response: RazorpaySuccess) => void;
  modal: { ondismiss: () => void; confirm_close?: boolean };
}

export type RazorpayConstructor = new (options: RazorpayOptions) => RazorpayInstance;

function razorpayGlobal(): RazorpayConstructor | undefined {
  return (globalThis as { Razorpay?: RazorpayConstructor }).Razorpay;
}

/** Loads Checkout.js once per page (a later payment reuses it). */
export async function loadRazorpay(): Promise<RazorpayConstructor> {
  const existing = razorpayGlobal();
  if (existing) return existing;
  await loadScript(RAZORPAY_CHECKOUT_SRC);
  const loaded = razorpayGlobal();
  if (!loaded) throw new Error('Razorpay Checkout did not load');
  return loaded;
}

/** The server's options as Checkout.js expects them. */
export function toRazorpayOptions(
  options: RazorpayCheckoutOptions,
  callbacks: Pick<RazorpayOptions, 'handler' | 'modal'>,
): RazorpayOptions {
  return {
    key: options.keyId,
    order_id: options.orderId,
    amount: options.amount,
    currency: options.currency,
    name: options.name,
    description: options.description,
    prefill: options.prefill,
    notes: options.notes,
    ...callbacks,
  };
}

const clip = (value: string | undefined, max: number) =>
  value === undefined || value === '' ? undefined : value.slice(0, max);

/** The `payment.failed` payload trimmed to what POST /checkout/orders/:id/failure accepts. */
export function failureReport(event: RazorpayFailureEvent): ClientPaymentFailure {
  const error = event.error ?? {};
  const paymentId = error.metadata?.payment_id;
  // Undefined fields are left out of the JSON body.
  return {
    code: clip(error.code, 100),
    description: clip(error.description, 255),
    source: clip(error.source, 60),
    step: clip(error.step, 60),
    reason: clip(error.reason, 100),
    paymentId: paymentId && /^pay_[A-Za-z0-9]+$/.test(paymentId) ? paymentId : undefined,
  };
}
