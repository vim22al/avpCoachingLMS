import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { presetRange } from '../src/features/admin-overview/range';
import { ADMIN, mockApi, signedInAs } from './helpers/api';
import { overview, studentDetail, studentItem } from './helpers/admin';
import { adminCourse, paginated } from './helpers/courses';
import { adminOrderItem } from './helpers/payments';
import { renderRoute } from './helpers/render';

describe('admin overview', () => {
  it('shows the KPI tiles, the not-computed metrics and the recent lists', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/overview': { body: { data: overview() } },
    });
    renderRoute('/admin');

    expect(await screen.findByText('Gross sales', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText('₹9,998')).toBeInTheDocument();
    expect(screen.getByText('₹9,499')).toBeInTheDocument();
    expect(screen.getByText('66.7%')).toBeInTheDocument();
    expect(screen.getByText('2 bought · 2 free · 1 manual')).toBeInTheDocument();
    expect(screen.getAllByText('Not computed').length).toBeGreaterThan(0);
    expect(screen.getByText(/Settlement \(after Razorpay fees/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Meera Shah' })).toHaveAttribute(
      'href',
      '/admin/students/user-2',
    );
    // Every paid order gave access: no warning.
    expect(screen.queryByText(/without course access/)).not.toBeInTheDocument();
    // Default range: the last 30 IST days.
    const first = api.callsTo('GET', '/admin/overview')[0]!;
    expect(first.query.get('from')).toBe(presetRange('30d').from);
    expect(first.query.get('to')).toBe(presetRange('30d').to);
  });

  it('shows a negative net when refunds of earlier sales outweigh the range', async () => {
    const sales = {
      ...overview().sales,
      grossSalesPaise: 0,
      capturedPayments: 0,
      refundsPaise: 49900,
      netCollectedPaise: -49900,
    };
    mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/overview': { body: { data: overview({ sales }) } },
    });
    renderRoute('/admin');

    expect(await screen.findByText('-₹499', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText('Net collected')).toBeInTheDocument();
  });

  it('warns about paid orders that gave no course access', async () => {
    mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/overview': {
        body: {
          data: overview({
            paidWithoutEnrollment: {
              count: 9,
              orders: [adminOrderItem({ id: 'ord-late', orderNumber: 'ORD-2026-LATE2345' })],
            },
          }),
        },
      },
    });
    renderRoute('/admin');

    expect(
      await screen.findByText('9 paid orders without course access', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ORD-2026-LATE2345' })).toHaveAttribute(
      'href',
      '/admin/orders/ord-late',
    );
    expect(screen.getByText('Showing the newest 1.')).toBeInTheDocument();
  });

  it('reloads the figures for another range', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/overview': { body: { data: overview() } },
    });
    renderRoute('/admin');
    await screen.findByText('Gross sales', {}, { timeout: 5000 });

    await userEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    await waitFor(() => expect(api.callsTo('GET', '/admin/overview')).toHaveLength(2));
    expect(api.callsTo('GET', '/admin/overview')[1]!.query.get('from')).toBe(
      presetRange('7d').from,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Custom' }));
    const from = screen.getByLabelText('From');
    const to = screen.getByLabelText('To');
    await userEvent.clear(from);
    await userEvent.type(from, '2026-10-10');
    await userEvent.clear(to);
    await userEvent.type(to, '2026-10-01');
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(
      await screen.findByText('The start date must be on or before the end date.'),
    ).toBeInTheDocument();

    await userEvent.clear(to);
    await userEvent.type(to, '2026-10-20');
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => {
      const last = api.callsTo('GET', '/admin/overview').at(-1)!;
      expect(last.query.get('from')).toBe('2026-10-10');
      expect(last.query.get('to')).toBe('2026-10-20');
    });
  });
});

function studentApi(extra: Parameters<typeof mockApi>[0] = {}) {
  return mockApi({
    ...signedInAs(ADMIN),
    'GET /admin/students': { body: paginated([studentItem()], { pageSize: 20 }) },
    'GET /admin/students/user-student': { body: { data: studentDetail() } },
    ...extra,
  });
}

describe('admin students', () => {
  it('lists students and filters them through the URL', async () => {
    const api = studentApi();
    renderRoute('/admin/students');

    expect(
      (await screen.findAllByRole('link', { name: 'Asha Student' }, { timeout: 5000 })).length,
    ).toBeGreaterThan(0);
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'SUSPENDED');
    await waitFor(() =>
      expect(api.callsTo('GET', '/admin/students').at(-1)!.query.get('status')).toBe('SUSPENDED'),
    );
    await userEvent.selectOptions(screen.getByLabelText('Email'), 'false');
    await userEvent.selectOptions(screen.getByLabelText('Sort'), 'name');
    await userEvent.type(screen.getByLabelText('Name or email'), 'asha');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => {
      const query = api.callsTo('GET', '/admin/students').at(-1)!.query;
      expect(query.get('q')).toBe('asha');
      expect(query.get('verified')).toBe('false');
      expect(query.get('sort')).toBe('name');
      expect(query.get('status')).toBe('SUSPENDED');
    });
  });

  it('asks for a reason before suspending', async () => {
    const api = studentApi({
      'POST /admin/students/user-student/suspend': {
        body: { data: studentDetail({ status: 'SUSPENDED', sessions: [] }) },
      },
    });
    renderRoute('/admin/students/user-student');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Suspend' }, { timeout: 5000 }),
    );
    const dialog = await screen.findByRole('alertdialog', { name: 'Suspend Asha Student?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Suspend student' }));
    expect(
      await within(dialog).findByText('Give a short reason (at least 3 characters)'),
    ).toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/students/user-student/suspend')).toHaveLength(0);

    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Shared the account');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Suspend student' }));
    expect(await screen.findByText('Student suspended')).toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/students/user-student/suspend')[0]!.body).toEqual({
      reason: 'Shared the account',
    });
  });

  it('enrolls the student in a course by hand', async () => {
    const api = studentApi({
      'GET /admin/courses': {
        body: paginated([
          adminCourse({ id: 'course-1', title: 'Spoken English' }),
          adminCourse({ id: 'course-2', title: 'Excel Basics' }),
        ]),
      },
      'POST /admin/enrollments': {
        status: 201,
        body: {
          data: {
            id: 'enr-2',
            user: { id: 'user-student', name: 'Asha Student', email: 'asha@example.com' },
            course: { id: 'course-2', slug: 'excel', title: 'Excel Basics' },
            source: 'MANUAL',
            status: 'ACTIVE',
            enrolledAt: '2026-11-01T09:00:00.000Z',
            expiresAt: null,
            revokedAt: null,
            revokedReason: null,
            manualReason: 'Paid by bank transfer',
            grantedBy: { id: 'user-admin', name: 'Ravi Admin' },
            orderId: null,
          },
        },
      },
    });
    renderRoute('/admin/students/user-student');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Enroll in a course' }, { timeout: 5000 }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Enroll Asha Student' });
    const course = await within(dialog).findByLabelText(/Course/);
    // Already enrolled (active) courses are not offered.
    expect(within(course).queryByRole('option', { name: 'Spoken English' })).toBeNull();
    await userEvent.selectOptions(course, 'course-2');
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Paid by bank transfer');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enroll student' }));

    expect(await screen.findByText('Student enrolled')).toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/enrollments')[0]!.body).toEqual({
      userId: 'user-student',
      courseId: 'course-2',
      reason: 'Paid by bank transfer',
    });
  });

  it('signs out one session after confirming', async () => {
    const api = studentApi({
      'DELETE /admin/students/user-student/sessions/sess-1': {
        body: { data: { revokedSessions: 1 } },
      },
    });
    renderRoute('/admin/students/user-student');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign out Chrome on Android' }, { timeout: 5000 }),
    );
    const dialog = await screen.findByRole('alertdialog', { name: 'Sign out this session?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign out' }));

    expect(await screen.findByText('Signed out of 1 session')).toBeInTheDocument();
    expect(api.callsTo('DELETE', '/admin/students/user-student/sessions/sess-1')).toHaveLength(1);
  });

  it('reports when a reset email could not be sent', async () => {
    studentApi({
      'POST /admin/students/user-student/password-reset': { body: { data: { emailSent: false } } },
    });
    renderRoute('/admin/students/user-student');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Send password reset' }, { timeout: 5000 }),
    );
    const dialog = await screen.findByRole('alertdialog', { name: 'Send a password reset link?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send email' }));

    expect(await screen.findByText(/the email provider refused the message/i)).toBeInTheDocument();
  });
});
