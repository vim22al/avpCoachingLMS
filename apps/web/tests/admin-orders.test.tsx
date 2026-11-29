import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { dayEndIso, dayStartIso } from '../src/features/admin-orders/date-filters';
import { ADMIN, apiErrorResponse, mockApi, signedInAs, TEST_CSRF_TOKEN } from './helpers/api';
import { paginated } from './helpers/courses';
import { adminOrderDetail, adminOrderItem, adminPayment, adminRefund } from './helpers/payments';
import { renderRoute } from './helpers/render';

function adminApi(extra: Parameters<typeof mockApi>[0] = {}) {
  return mockApi({
    ...signedInAs(ADMIN),
    'GET /admin/orders': { body: paginated([adminOrderItem()], { pageSize: 20 }) },
    'GET /admin/payments': { body: paginated([adminPayment()], { pageSize: 20 }) },
    'GET /admin/orders/ord-1': { body: { data: adminOrderDetail() } },
    ...extra,
  });
}

describe('admin orders', () => {
  it('sends the URL filters to the API and the CSV export', async () => {
    const api = adminApi();
    const { router } = renderRoute(
      '/admin/orders?q=asha&status=PAID&from=2026-10-01&to=2026-10-31',
    );

    // The first render loads the lazy page module, which can be slow on a cold cache.
    expect(
      await screen.findAllByRole('link', { name: 'ORD-2026-ABCD2345' }, { timeout: 5000 }),
    ).not.toHaveLength(0);
    const query = api.callsTo('GET', '/admin/orders')[0]!.query;
    expect(query.get('q')).toBe('asha');
    expect(query.get('status')).toBe('PAID');
    expect(query.get('from')).toBe(dayStartIso('2026-10-01'));
    expect(query.get('to')).toBe(dayEndIso('2026-10-31'));

    const csv = new URL(
      screen.getByRole('link', { name: 'Export CSV' }).getAttribute('href')!,
      'http://localhost',
    );
    expect(csv.pathname).toBe('/api/v1/admin/exports/orders.csv');
    expect(Object.fromEntries(csv.searchParams)).toEqual({
      q: 'asha',
      status: 'PAID',
      from: dayStartIso('2026-10-01'),
      to: dayEndIso('2026-10-31'),
    });

    await userEvent.selectOptions(screen.getByLabelText('Status'), 'REFUNDED');
    await waitFor(() => expect(router.state.location.search).toContain('status=REFUNDED'));
    await waitFor(() =>
      expect(api.callsTo('GET', '/admin/orders').at(-1)!.query.get('status')).toBe('REFUNDED'),
    );
    expect(screen.getByRole('link', { name: 'Export CSV' }).getAttribute('href')).toContain(
      'status=REFUNDED',
    );
  });

  it('shows an order with its items, payments, refunds and coupon', async () => {
    adminApi({
      'GET /admin/orders/ord-1': {
        body: {
          data: adminOrderDetail({
            status: 'PARTIALLY_REFUNDED',
            couponCode: 'WELCOME10',
            redemption: {
              couponId: 'cpn-1',
              code: 'WELCOME10',
              status: 'CONFIRMED',
              discountPaise: 30000,
            },
            payments: [
              {
                ...adminPayment({
                  status: 'PARTIALLY_REFUNDED',
                  amountRefundedPaise: 100000,
                  refundablePaise: 199900,
                }),
                refunds: [adminRefund()],
              },
            ],
          }),
        },
      },
    });
    renderRoute('/admin/orders/ord-1');

    expect(await screen.findByRole('heading', { name: 'ORD-2026-ABCD2345' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Spoken English' })).toBeInTheDocument();
    expect(screen.getByText(/WELCOME10 \(−₹300\)/)).toBeInTheDocument();
    expect(screen.getByText('pay_Gw1')).toBeInTheDocument();
    expect(screen.getByText('Asked within 7 days')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refund payment pay_Gw1' })).toBeInTheDocument();
  });
});

describe('admin payments', () => {
  it('filters by status and syncs a payment with Razorpay', async () => {
    const failed = adminPayment({
      status: 'FAILED',
      refundablePaise: 0,
      errorCode: 'BAD_REQUEST_ERROR',
      errorDescription: 'Card declined',
    });
    const api = adminApi({
      'GET /admin/payments': { body: paginated([failed], { pageSize: 20 }) },
      'POST /admin/payments/pay-1/sync': { body: { data: { ...failed, status: 'PAID' } } },
    });
    renderRoute('/admin/payments?status=FAILED');

    expect((await screen.findAllByText('Card declined')).length).toBeGreaterThan(0);
    expect(api.callsTo('GET', '/admin/payments')[0]!.query.get('status')).toBe('FAILED');
    // Failed payments can't be refunded.
    expect(screen.queryByRole('button', { name: /Refund payment/ })).not.toBeInTheDocument();

    await userEvent.click(
      screen.getAllByRole('button', { name: 'Sync payment pay_Gw1 with Razorpay' })[0]!,
    );
    expect(await screen.findByText('Synced with Razorpay')).toBeInTheDocument();
    const sync = api.callsTo('POST', '/admin/payments/pay-1/sync')[0]!;
    expect(sync.headers.get('X-CSRF-Token')).toBe(TEST_CSRF_TOKEN);
  });
});

async function openRefund() {
  await userEvent.click(
    (await screen.findAllByRole('button', { name: 'Refund payment pay_Gw1' }))[0]!,
  );
  return screen.findByRole('dialog', { name: 'Refund payment' });
}

describe('refund dialog', () => {
  it('blocks an amount above the refundable remainder and defaults access by amount', async () => {
    const api = adminApi({
      'POST /admin/payments/pay-1/refunds': {
        status: 201,
        body: {
          data: {
            refund: adminRefund({ amountPaise: 100000 }),
            payment: adminPayment({ status: 'PARTIALLY_REFUNDED' }),
          },
        },
      },
    });
    renderRoute('/admin/payments');
    const dialog = await openRefund();

    const amount = within(dialog).getByLabelText(/Amount/);
    expect(amount).toHaveValue('2999');
    expect(within(dialog).getByLabelText(/Remove the student’s access/)).toBeChecked();
    expect(within(dialog).getByText(/full refund, so access is removed/)).toBeInTheDocument();

    await userEvent.clear(amount);
    await userEvent.type(amount, '3000');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Duplicate purchase');
    await userEvent.click(within(dialog).getByRole('button', { name: /^Refund/ }));
    expect(await within(dialog).findByText('At most ₹2,999 can be refunded')).toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/payments/pay-1/refunds')).toHaveLength(0);

    await userEvent.clear(amount);
    await userEvent.type(amount, '1000');
    expect(within(dialog).getByLabelText(/Keep the student’s access/)).toBeChecked();
    expect(within(dialog).getByText(/partial refund, so access is kept/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Refund ₹1,000' }));

    expect(await screen.findByText('Refund processed')).toBeInTheDocument();
    const body = api.callsTo('POST', '/admin/payments/pay-1/refunds')[0]!.body as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      amountPaise: 100000,
      reason: 'Duplicate purchase',
      enrollmentAction: 'KEEP',
    });
    expect(body.idempotencyKey).toEqual(expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/));
  });

  it('requires a reason', async () => {
    const api = adminApi();
    renderRoute('/admin/payments');
    const dialog = await openRefund();

    await userEvent.click(within(dialog).getByRole('button', { name: /^Refund/ }));
    expect(await within(dialog).findByText('Give a reason')).toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/payments/pay-1/refunds')).toHaveLength(0);
  });

  it('reuses one idempotency key and explains 502 and 409 answers', async () => {
    let attempt = 0;
    const api = adminApi({
      'POST /admin/payments/pay-1/refunds': () => {
        attempt += 1;
        return attempt === 1
          ? apiErrorResponse(
              502,
              'PROVIDER_ERROR',
              'The refund was recorded, but the payment service did not answer.',
            )
          : apiErrorResponse(409, 'CONFLICT', 'This refund was already requested.');
      },
    });
    renderRoute('/admin/payments');
    const dialog = await openRefund();

    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Course not as described');
    const submit = within(dialog).getByRole('button', { name: 'Refund ₹2,999' });
    await userEvent.click(submit);
    expect(
      await within(dialog).findByText('Outcome unknown — do not refund again'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/reconciled with Razorpay automatically/)).toBeInTheDocument();

    await userEvent.click(submit);
    expect(await within(dialog).findByText('Already requested')).toBeInTheDocument();

    const [first, second] = api.callsTo('POST', '/admin/payments/pay-1/refunds');
    expect((first!.body as { idempotencyKey: string }).idempotencyKey).toBe(
      (second!.body as { idempotencyKey: string }).idempotencyKey,
    );
    expect(first!.body).toMatchObject({ amountPaise: 299900, enrollmentAction: 'REVOKE' });
  });

  it('can try again after a refusal: a new key once nothing was refunded, else the same', async () => {
    let attempt = 0;
    const api = adminApi({
      'POST /admin/payments/pay-1/refunds': () => {
        attempt += 1;
        switch (attempt) {
          case 1:
            // Razorpay refused: the refund under this key is recorded as failed.
            return apiErrorResponse(
              409,
              'ILLEGAL_STATE',
              'The payment gateway refused the refund. The payment is too old to refund.',
            );
          case 2:
            // No answer: the refund may have gone through.
            return Promise.reject(new TypeError('Failed to fetch'));
          case 3:
            return apiErrorResponse(400, 'VALIDATION_ERROR', 'Request validation failed', {
              details: [{ path: 'amountPaise', message: 'At most ₹1,000 can be refunded.' }],
            });
          default:
            return {
              status: 201,
              body: { data: { refund: adminRefund(), payment: adminPayment() } },
            };
        }
      },
    });
    renderRoute('/admin/payments');
    const dialog = await openRefund();

    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Course not as described');
    const submit = within(dialog).getByRole('button', { name: 'Refund ₹2,999' });
    await userEvent.click(submit);
    expect(await within(dialog).findByText('Refund not possible')).toBeInTheDocument();
    await userEvent.click(submit);
    expect(await within(dialog).findByText('Could not refund')).toBeInTheDocument();
    await userEvent.click(submit);
    expect(await within(dialog).findByText('At most ₹1,000 can be refunded.')).toBeInTheDocument();
    await userEvent.click(submit);
    expect(await screen.findByText('Refund processed')).toBeInTheDocument();

    const keys = api
      .callsTo('POST', '/admin/payments/pay-1/refunds')
      .map((call) => (call.body as { idempotencyKey: string }).idempotencyKey);
    expect(keys).toHaveLength(4);
    // Refused, so nothing came of the first key: the retry must not be "already requested".
    expect(keys[1]).not.toBe(keys[0]);
    // The lost answer may hide a refund: the retry repeats the key so it can't refund twice.
    expect(keys[2]).toBe(keys[1]);
    // Rejected before anything was stored under the key.
    expect(keys[3]).not.toBe(keys[2]);
  });

  it('uses a new idempotency key each time the dialog opens', async () => {
    const api = adminApi({
      'POST /admin/payments/pay-1/refunds': apiErrorResponse(
        409,
        'ILLEGAL_STATE',
        'A refund of this payment is still being processed.',
      ),
    });
    renderRoute('/admin/payments');

    let dialog = await openRefund();
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'First try');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Refund ₹2,999' }));
    expect(
      await within(dialog).findByText('A refund of this payment is still being processed.'),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    dialog = await openRefund();
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Second try');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Refund ₹2,999' }));
    await waitFor(() =>
      expect(api.callsTo('POST', '/admin/payments/pay-1/refunds')).toHaveLength(2),
    );
    const [first, second] = api.callsTo('POST', '/admin/payments/pay-1/refunds');
    expect((first!.body as { idempotencyKey: string }).idempotencyKey).not.toBe(
      (second!.body as { idempotencyKey: string }).idempotencyKey,
    );
  });
});
