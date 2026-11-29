import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RazorpayOptions } from '../src/features/checkout/razorpay';
import { RAZORPAY_CHECKOUT_SRC } from '../src/features/checkout/razorpay';
import {
  apiErrorResponse,
  mockApi,
  signedInAs,
  STUDENT,
  TEST_CSRF_TOKEN,
  type ApiCall,
} from './helpers/api';
import { courseDetail } from './helpers/courses';
import { checkoutOrder, createdOrder, paidOrder, quote, razorpayOptions } from './helpers/payments';
import { renderRoute } from './helpers/render';

// Checkout.js is never loaded in tests: the script loader is mocked, and "loading" it installs a
// fake `Razorpay` constructor whose callbacks the tests fire by hand.
const rzp = vi.hoisted(() => {
  type Handler = (payload: unknown) => void;
  class FakeRazorpay {
    static instances: FakeRazorpay[] = [];
    options: RazorpayOptions;
    events: Record<string, Handler> = {};
    open = vi.fn();
    close = vi.fn();
    constructor(options: RazorpayOptions) {
      this.options = options;
      FakeRazorpay.instances.push(this);
    }
    on(event: string, handler: Handler) {
      this.events[event] = handler;
    }
  }
  return { FakeRazorpay, loaded: [] as string[] };
});

vi.mock('../src/features/learning/player/load-script', () => ({
  loadScript: (src: string) => {
    rzp.loaded.push(src);
    vi.stubGlobal('Razorpay', rzp.FakeRazorpay);
    return Promise.resolve();
  },
}));

beforeEach(() => {
  rzp.FakeRazorpay.instances.length = 0;
  rzp.loaded.length = 0;
});

const CHECKOUT = '/checkout/spoken-english';
const STATUS_PATH = '/checkout/orders/ord-1';

function checkoutApi(extra: Parameters<typeof mockApi>[0] = {}, user = STUDENT) {
  return mockApi({
    ...signedInAs(user),
    'GET /courses/spoken-english': { body: { data: courseDetail() } },
    'POST /checkout/quote': (call: ApiCall) => {
      const code = (call.body as { couponCode?: string }).couponCode;
      if (code === undefined) return { body: { data: quote() } };
      if (code === 'SAVE500') {
        return {
          body: {
            data: quote({
              discountPaise: 50000,
              totalPaise: 249900,
              couponApplied: { code, type: 'FIXED', percentOff: null, discountPaise: 50000 },
            }),
          },
        };
      }
      return apiErrorResponse(400, 'INVALID_COUPON', 'This coupon has expired.');
    },
    'POST /checkout/orders': { status: 201, body: { data: createdOrder() } },
    'POST /checkout/verify': { body: { data: { orderStatus: 'PAID' } } },
    'POST /checkout/orders/ord-1/failure': { status: 204 },
    'GET /checkout/orders/ord-1': { body: { data: paidOrder() } },
    ...extra,
  });
}

async function payButton(name = 'Pay ₹2,999') {
  return screen.findByRole('button', { name });
}

const lastRazorpay = () => rzp.FakeRazorpay.instances.at(-1)!;

describe('checkout page', () => {
  it('shows the server price and applies a valid coupon', async () => {
    const api = checkoutApi();
    renderRoute(CHECKOUT);

    // The first render loads the lazy page module, which can be slow on a cold cache.
    expect(
      await screen.findByRole('heading', { name: 'Checkout' }, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(await payButton()).toBeEnabled();
    // The list price is shown struck through next to the sale price.
    expect(screen.getByText('₹4,999')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Coupon code'), 'save500');
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(await screen.findByText('−₹500')).toBeInTheDocument();
    expect(screen.getByText(/applied/)).toHaveTextContent('Coupon SAVE500 applied');
    const quoteCalls = api.callsTo('POST', '/checkout/quote');
    expect(quoteCalls.at(-1)?.body).toEqual({ courseId: 'course-1', couponCode: 'SAVE500' });

    await userEvent.click(await payButton('Pay ₹2,499'));
    await waitFor(() => expect(api.callsTo('POST', '/checkout/orders')).toHaveLength(1));
    expect(api.callsTo('POST', '/checkout/orders')[0]!.body).toEqual({
      courseId: 'course-1',
      couponCode: 'SAVE500',
    });
  });

  it('explains an invalid coupon and keeps the price', async () => {
    checkoutApi();
    renderRoute(CHECKOUT);

    await userEvent.type(await screen.findByLabelText('Coupon code'), 'OLDCODE');
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(await screen.findByText('This coupon has expired.')).toBeInTheDocument();
    expect(screen.getByLabelText('Coupon code')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Pay ₹2,999' })).toBeInTheDocument();
  });

  it('goes straight to the success page when nothing is due', async () => {
    const api = checkoutApi({
      'POST /checkout/orders': {
        status: 201,
        body: { data: createdOrder({ status: 'PAID', totalPaise: 0, razorpay: null }) },
      },
    });
    const { router } = renderRoute(CHECKOUT);

    await userEvent.click(await payButton());

    expect(await screen.findByRole('heading', { name: 'Payment successful' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(STATUS_PATH);
    expect(screen.getByRole('link', { name: 'Start learning' })).toHaveAttribute(
      'href',
      '/learn/course-1',
    );
    expect(screen.getByText('ORD-2026-ABCD2345')).toBeInTheDocument();
    expect(rzp.loaded).toHaveLength(0);
    expect(api.callsTo('POST', '/checkout/verify')).toHaveLength(0);
  });

  it('pays with the development gateway, verifies and polls until PAID', async () => {
    let polls = 0;
    const api = checkoutApi({
      'POST /checkout/orders': {
        status: 201,
        body: { data: createdOrder({ razorpay: razorpayOptions({ gateway: 'mock' }) }) },
      },
      'POST /checkout/mock-pay': {
        body: {
          data: {
            orderStatus: 'PENDING',
            verify: {
              orderId: 'ord-1',
              razorpay_order_id: 'order_Gw1',
              razorpay_payment_id: 'pay_Mock1',
              razorpay_signature: 'a'.repeat(64),
            },
          },
        },
      },
      'GET /checkout/orders/ord-1': () => {
        polls += 1;
        return { body: { data: polls === 1 ? checkoutOrder() : paidOrder() } };
      },
    });
    renderRoute(CHECKOUT);

    await userEvent.click(await payButton());
    const dialog = await screen.findByRole('dialog', { name: 'Development payment' });
    expect(within(dialog).getByText(/Test mode/)).toBeInTheDocument();
    expect(rzp.loaded).toHaveLength(0);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Pay ₹2,999' }));

    // A passing state, replaced as soon as the order is PAID: finding it is the check (asserting
    // on the element afterwards races with that re-render).
    await screen.findByText('Confirming your payment…');
    expect(
      await screen.findByRole('heading', { name: 'Payment successful' }, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(api.callsTo('POST', '/checkout/mock-pay')[0]!.body).toEqual({
      orderId: 'ord-1',
      outcome: 'success',
    });
    const verify = api.callsTo('POST', '/checkout/verify')[0]!;
    expect(verify.body).toEqual({
      orderId: 'ord-1',
      razorpay_order_id: 'order_Gw1',
      razorpay_payment_id: 'pay_Mock1',
      razorpay_signature: 'a'.repeat(64),
    });
    expect(verify.headers.get('X-CSRF-Token')).toBe(TEST_CSRF_TOKEN);
    expect(polls).toBeGreaterThanOrEqual(2);
  });

  it('opens Razorpay Checkout with the server options and verifies the handler fields', async () => {
    const api = checkoutApi();
    const { router } = renderRoute(CHECKOUT);

    await userEvent.click(await payButton());

    await waitFor(() => expect(rzp.FakeRazorpay.instances).toHaveLength(1));
    expect(rzp.loaded).toEqual([RAZORPAY_CHECKOUT_SRC]);
    const checkout = lastRazorpay();
    expect(checkout.open).toHaveBeenCalledTimes(1);
    expect(checkout.options).toMatchObject({
      key: 'rzp_test_key123',
      order_id: 'order_Gw1',
      amount: 299900,
      currency: 'INR',
      prefill: { email: 'asha@example.com' },
    });
    expect(screen.getByRole('button', { name: 'Pay ₹2,999' })).toBeDisabled();

    checkout.options.handler({
      razorpay_order_id: 'order_Gw1',
      razorpay_payment_id: 'pay_Real1',
      razorpay_signature: 'b'.repeat(64),
    });

    await waitFor(() => expect(router.state.location.pathname).toBe(STATUS_PATH));
    expect(router.state.location.search).toBe('');
    expect(api.callsTo('POST', '/checkout/verify')[0]!.body).toEqual({
      orderId: 'ord-1',
      razorpay_order_id: 'order_Gw1',
      razorpay_payment_id: 'pay_Real1',
      razorpay_signature: 'b'.repeat(64),
    });
    expect(await screen.findByRole('heading', { name: 'Payment successful' })).toBeInTheDocument();
  });

  it('records payment.failed and lets the student retry without reloading Checkout.js', async () => {
    const api = checkoutApi();
    renderRoute(CHECKOUT);

    await userEvent.click(await payButton());
    await waitFor(() => expect(rzp.FakeRazorpay.instances).toHaveLength(1));
    const first = lastRazorpay();
    first.events['payment.failed']!({
      error: {
        code: 'BAD_REQUEST_ERROR',
        description: 'Your bank declined the payment.',
        source: 'bank',
        step: 'payment_authorization',
        reason: 'payment_failed',
        metadata: { order_id: 'order_Gw1', payment_id: 'pay_Fail1' },
      },
    });

    expect(await screen.findByText('Your bank declined the payment.')).toBeInTheDocument();
    expect(first.close).toHaveBeenCalled();
    await waitFor(() =>
      expect(api.callsTo('POST', '/checkout/orders/ord-1/failure')).toHaveLength(1),
    );
    expect(api.callsTo('POST', '/checkout/orders/ord-1/failure')[0]!.body).toEqual({
      code: 'BAD_REQUEST_ERROR',
      description: 'Your bank declined the payment.',
      source: 'bank',
      step: 'payment_authorization',
      reason: 'payment_failed',
      paymentId: 'pay_Fail1',
    });
    // Closing the form after the failure is not reported twice.
    first.options.modal.ondismiss();
    expect(api.callsTo('POST', '/checkout/orders/ord-1/failure')).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: 'Try again · ₹2,999' }));
    await waitFor(() => expect(rzp.FakeRazorpay.instances).toHaveLength(2));
    expect(lastRazorpay().open).toHaveBeenCalled();
    expect(api.callsTo('POST', '/checkout/orders')).toHaveLength(2);
    expect(rzp.loaded).toHaveLength(1);
  });

  it('reports a closed payment form and offers to try again', async () => {
    const api = checkoutApi();
    renderRoute(CHECKOUT);

    await userEvent.click(await payButton());
    await waitFor(() => expect(rzp.FakeRazorpay.instances).toHaveLength(1));
    lastRazorpay().options.modal.ondismiss();

    expect(await screen.findByText('Payment not completed')).toBeInTheDocument();
    await waitFor(() =>
      expect(api.callsTo('POST', '/checkout/orders/ord-1/failure')[0]?.body).toEqual({
        reason: 'dismissed',
      }),
    );
    expect(screen.getByRole('button', { name: 'Try again · ₹2,999' })).toBeEnabled();
  });

  it('creates only one order on a double click', async () => {
    let release: () => void = () => undefined;
    const api = checkoutApi({
      'POST /checkout/orders': () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 201, body: { data: createdOrder() } });
        }),
    });
    renderRoute(CHECKOUT);

    await userEvent.dblClick(await payButton());
    await waitFor(() => expect(api.callsTo('POST', '/checkout/orders')).toHaveLength(1));
    release();
    await waitFor(() => expect(rzp.FakeRazorpay.instances).toHaveLength(1));
    expect(api.callsTo('POST', '/checkout/orders')).toHaveLength(1);
  });

  it('asks an unverified student to verify their email before paying', async () => {
    const api = checkoutApi({}, { ...STUDENT, emailVerified: false });
    renderRoute(CHECKOUT);

    expect(await screen.findByText('Verify your email to buy')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend verification email' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pay/ })).not.toBeInTheDocument();
    expect(api.callsTo('POST', '/checkout/orders')).toHaveLength(0);
  });

  it('offers to pay once the email is verified in another tab, without a reload', async () => {
    let user = { ...STUDENT, emailVerified: false };
    const api = checkoutApi({ 'GET /auth/me': () => ({ body: { data: { user } } }) });
    renderRoute(CHECKOUT);

    expect(await screen.findByText('Verify your email to buy')).toBeInTheDocument();
    const reads = api.callsTo('GET', '/auth/me').length;

    // The emailed link verifies the address in a new tab; the student comes back to this one.
    user = { ...STUDENT, emailVerified: true };
    fireEvent(document, new Event('visibilitychange'));

    expect(await payButton()).toBeEnabled();
    expect(screen.queryByText('Verify your email to buy')).not.toBeInTheDocument();
    expect(api.callsTo('GET', '/auth/me')).toHaveLength(reads + 1);
    // Verified now, so coming back again doesn't ask again.
    fireEvent.focus(window);
    fireEvent(document, new Event('visibilitychange'));
    expect(api.callsTo('GET', '/auth/me')).toHaveLength(reads + 1);
  });

  it('shows the verify-email notice when the server answers EMAIL_NOT_VERIFIED', async () => {
    checkoutApi({
      'POST /checkout/orders': apiErrorResponse(403, 'EMAIL_NOT_VERIFIED', 'Verify first'),
    });
    renderRoute(CHECKOUT);

    await userEvent.click(await payButton());
    expect(await screen.findByText('Verify your email to buy')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend verification email' })).toBeInTheDocument();
  });

  it('tells an enrolled student there is nothing to pay', async () => {
    checkoutApi({
      'POST /checkout/quote': apiErrorResponse(409, 'ALREADY_ENROLLED', 'Already enrolled'),
    });
    renderRoute(CHECKOUT);

    expect(await screen.findByText('You already have this course')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue learning' })).toHaveAttribute(
      'href',
      '/learn/course-1',
    );
  });
});

describe('order status page', () => {
  it('shows a failed payment with a retry link back to checkout', async () => {
    checkoutApi({
      'GET /checkout/orders/ord-1': {
        body: {
          data: checkoutOrder({ status: 'FAILED', lastPaymentError: 'Card expired.' }),
        },
      },
    });
    renderRoute(`${STATUS_PATH}?course=spoken-english`);

    expect(await screen.findByRole('heading', { name: 'Payment failed' })).toBeInTheDocument();
    expect(screen.getByText('Card expired.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', CHECKOUT);
  });

  it('lists purchases with refund badges linking to each order', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      'GET /me/orders': {
        body: {
          data: [
            {
              id: 'ord-1',
              orderNumber: 'ORD-2026-ABCD2345',
              status: 'PARTIALLY_REFUNDED',
              subtotalPaise: 299900,
              discountPaise: 0,
              totalPaise: 299900,
              currency: 'INR',
              createdAt: '2026-11-01T09:00:00.000Z',
              paidAt: '2026-11-01T09:00:00.000Z',
              items: [
                {
                  courseId: 'course-1',
                  courseTitle: 'Spoken English',
                  unitPricePaise: 299900,
                  discountPaise: 0,
                  finalPricePaise: 299900,
                },
              ],
            },
          ],
          meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
        },
      },
    });
    renderRoute('/dashboard/purchases');

    const links = await screen.findAllByRole('link', { name: 'ORD-2026-ABCD2345' });
    expect(links[0]).toHaveAttribute('href', STATUS_PATH);
    expect(screen.getAllByText('Partly refunded').length).toBeGreaterThan(0);
  });
});
