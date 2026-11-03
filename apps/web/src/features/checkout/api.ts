import type {
  CheckoutOrder,
  CheckoutQuote,
  CheckoutRequest,
  ClientPaymentFailure,
  CreateOrderResponse,
  MockPayResponse,
  VerifyPaymentRequest,
  VerifyPaymentResponse,
} from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';

// Student checkout (docs/API.md §6, ARCHITECTURE.md §6.1). The browser only ever sends a course
// id and an optional coupon code: every amount comes from the server.

const id = (value: string) => encodeURIComponent(value);

/** The price the order would have, with an optional coupon (nothing is reserved). */
export function fetchQuote(input: CheckoutRequest): Promise<CheckoutQuote> {
  return apiData<CheckoutQuote>('/checkout/quote', { method: 'POST', json: input });
}

export function createOrder(input: CheckoutRequest): Promise<CreateOrderResponse> {
  return apiData<CreateOrderResponse>('/checkout/orders', { method: 'POST', json: input });
}

/** The Checkout.js success handler's fields, checked by the server (signature + gateway). */
export function verifyPayment(input: VerifyPaymentRequest): Promise<VerifyPaymentResponse> {
  return apiData<VerifyPaymentResponse>('/checkout/verify', { method: 'POST', json: input });
}

export function fetchCheckoutOrder(orderId: string): Promise<CheckoutOrder> {
  return apiData<CheckoutOrder>(`/checkout/orders/${id(orderId)}`);
}

/** Records what Checkout reported (a failed attempt or a closed form); changes nothing. */
export function reportPaymentFailure(orderId: string, report: ClientPaymentFailure): Promise<void> {
  return apiRequest(`/checkout/orders/${id(orderId)}/failure`, { method: 'POST', json: report });
}

/** DEVELOPMENT ONLY: the mock gateway's stand-in for Checkout.js. */
export function mockPay(orderId: string, outcome: 'success' | 'failure'): Promise<MockPayResponse> {
  return apiData<MockPayResponse>('/checkout/mock-pay', {
    method: 'POST',
    json: { orderId, outcome },
  });
}
