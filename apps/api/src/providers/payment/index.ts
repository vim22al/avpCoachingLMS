import type { Env } from '../../config/env.js';
import { MockPaymentGateway } from './mock-payment-gateway.js';
import type { PaymentGateway } from './payment-gateway.js';
import { RazorpayGateway } from './razorpay-gateway.js';

export type {
  CreateGatewayOrderInput,
  CreateGatewayRefundInput,
  GatewayOrder,
  GatewayPayment,
  GatewayPaymentStatus,
  GatewayRefund,
  GatewayRefundStatus,
  PaymentGateway,
  VerifiedPaymentWebhook,
} from './payment-gateway.js';
export { HANDLED_WEBHOOK_EVENTS, PaymentGatewayError } from './payment-gateway.js';
export { WebhookSignatureError } from '../video/video-provider.js';

/** A setting that parseEnv already requires for PAYMENT_GATEWAY=razorpay. */
function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is required when PAYMENT_GATEWAY=razorpay`);
  return value;
}

const FACTORIES: Record<Env['PAYMENT_GATEWAY'], (env: Env) => PaymentGateway> = {
  mock: (env) => {
    if (env.NODE_ENV === 'production') throw new Error('The mock payment gateway is dev-only');
    return new MockPaymentGateway();
  },
  razorpay: (env) =>
    new RazorpayGateway({
      keyId: required(env.RAZORPAY_KEY_ID, 'RAZORPAY_KEY_ID'),
      keySecret: required(env.RAZORPAY_KEY_SECRET, 'RAZORPAY_KEY_SECRET'),
      webhookSecret: required(env.RAZORPAY_WEBHOOK_SECRET, 'RAZORPAY_WEBHOOK_SECRET'),
    }),
};

/** Builds the gateway selected by PAYMENT_GATEWAY. */
export function createPaymentGateway(env: Env): PaymentGateway {
  return FACTORIES[env.PAYMENT_GATEWAY](env);
}
