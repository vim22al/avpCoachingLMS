import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ADMIN, apiErrorResponse, mockApi, signedInAs } from './helpers/api';
import { paginated } from './helpers/courses';
import { adminCoupon } from './helpers/payments';
import { renderRoute } from './helpers/render';

function couponApi(coupons = [adminCoupon()], extra: Parameters<typeof mockApi>[0] = {}) {
  return mockApi({
    ...signedInAs(ADMIN),
    'GET /admin/coupons': { body: paginated(coupons, { pageSize: 20 }) },
    ...extra,
  });
}

describe('admin coupons', () => {
  it('lists coupons with their discount and uses', async () => {
    couponApi([
      adminCoupon(),
      adminCoupon({
        id: 'cpn-2',
        code: 'FLAT200',
        type: 'FIXED',
        percentOff: null,
        amountOffPaise: 20000,
        maxRedemptions: 50,
        confirmedCount: 3,
        reservedCount: 1,
        isActive: false,
        appliesToAllCourses: false,
        courses: [{ id: 'course-1', title: 'Spoken English' }],
      }),
    ]);
    renderRoute('/admin/coupons');

    // The first render loads the lazy page module, which can be slow on a cold cache.
    expect((await screen.findAllByText('WELCOME10', {}, { timeout: 5000 })).length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByText('10% off').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₹200 off').length).toBeGreaterThan(0);
    expect(screen.getAllByText('4 / 50').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Inactive').length).toBeGreaterThan(0);
  });

  it('creates a coupon from the dialog', async () => {
    const api = couponApi([], {
      'POST /admin/coupons': (call) => ({
        status: 201,
        body: { data: adminCoupon({ code: (call.body as { code: string }).code }) },
      }),
    });
    renderRoute('/admin/coupons');

    await userEvent.click((await screen.findAllByRole('button', { name: 'New coupon' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'New coupon' });
    await userEvent.type(within(dialog).getByLabelText(/Code/), 'diwali20');
    await userEvent.type(within(dialog).getByLabelText(/Percent off/), '20');
    await userEvent.type(within(dialog).getByLabelText(/Maximum discount/), '500');
    await userEvent.type(within(dialog).getByLabelText(/Total uses/), '100');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create coupon' }));

    expect(await screen.findByText('Coupon created')).toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/coupons')[0]!.body).toEqual({
      code: 'DIWALI20',
      type: 'PERCENT',
      percentOff: 20,
      amountOffPaise: null,
      maxDiscountPaise: 50000,
      minOrderPaise: 0,
      startsAt: null,
      expiresAt: null,
      maxRedemptions: 100,
      perUserLimit: 1,
      appliesToAllCourses: true,
      courseIds: [],
      isActive: true,
    });
  });

  it('checks the form before sending it', async () => {
    const api = couponApi([]);
    renderRoute('/admin/coupons');

    await userEvent.click((await screen.findAllByRole('button', { name: 'New coupon' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'New coupon' });
    await userEvent.type(within(dialog).getByLabelText(/Code/), 'X');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create coupon' }));

    expect(await within(dialog).findByText('Codes have at least 3 characters')).toBeInTheDocument();
    expect(within(dialog).getByText('Enter the percentage off')).toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/coupons')).toHaveLength(0);
  });

  it('sends only the changed fields and locks the code of a used coupon', async () => {
    const used = adminCoupon({ confirmedCount: 2 });
    const api = couponApi([used], {
      'PATCH /admin/coupons/cpn-1': { body: { data: { ...used, percentOff: 15 } } },
    });
    renderRoute('/admin/coupons');

    await userEvent.click(
      (await screen.findAllByRole('button', { name: 'Edit coupon WELCOME10' }))[0]!,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Edit coupon WELCOME10' });
    expect(within(dialog).getByLabelText(/Code/)).toBeDisabled();
    const percent = within(dialog).getByLabelText(/Percent off/);
    await userEvent.clear(percent);
    await userEvent.type(percent, '15');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save coupon' }));

    expect(await screen.findByText('Coupon saved')).toBeInTheDocument();
    expect(api.callsTo('PATCH', '/admin/coupons/cpn-1')[0]!.body).toEqual({ percentOff: 15 });
  });

  it('deletes an unused coupon', async () => {
    const api = couponApi([adminCoupon()], {
      'DELETE /admin/coupons/cpn-1': { status: 204 },
    });
    renderRoute('/admin/coupons');

    await userEvent.click(
      (await screen.findAllByRole('button', { name: 'Delete coupon WELCOME10' }))[0]!,
    );
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete this coupon?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete coupon' }));

    expect(await screen.findByText('Coupon deleted')).toBeInTheDocument();
    expect(api.callsTo('DELETE', '/admin/coupons/cpn-1')).toHaveLength(1);
  });

  it('suggests deactivating a used coupon that cannot be deleted', async () => {
    const api = couponApi([adminCoupon({ confirmedCount: 1 })], {
      'DELETE /admin/coupons/cpn-1': apiErrorResponse(
        409,
        'HAS_FINANCIAL_HISTORY',
        'This coupon has been used. Disable it instead of deleting it.',
      ),
      'PATCH /admin/coupons/cpn-1': {
        body: { data: adminCoupon({ confirmedCount: 1, isActive: false }) },
      },
    });
    renderRoute('/admin/coupons');

    await userEvent.click(
      (await screen.findAllByRole('button', { name: 'Delete coupon WELCOME10' }))[0]!,
    );
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete this coupon?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete coupon' }));

    expect(await within(dialog).findByText('This coupon has been used')).toBeInTheDocument();
    expect(within(dialog).getByText(/Deactivate it instead/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate instead' }));

    expect(await screen.findByText('Coupon deactivated')).toBeInTheDocument();
    await waitFor(() =>
      expect(api.callsTo('PATCH', '/admin/coupons/cpn-1')[0]?.body).toEqual({ isActive: false }),
    );
  });
});
