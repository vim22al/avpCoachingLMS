import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ADMIN, apiErrorResponse, mockApi, signedInAs } from './helpers/api';
import { adminCourse, paginated } from './helpers/courses';
import { renderRoute } from './helpers/render';
import {
  announcement,
  completionReport,
  courseReport,
  courseReportRow,
  revenueReport,
} from './helpers/phase10';

const RANGE = 'range=custom&from=2026-10-01&to=2026-10-07';
const REPORTS_PATH = `/admin/reports?${RANGE}`;
const COURSE_ID = '3c9d2b1a-8f7e-4d6c-9b5a-1e2f3a4b5c6d';

const lastQuery = (api: ReturnType<typeof mockApi>, path: string) =>
  Object.fromEntries(api.callsTo('GET', path).at(-1)!.query);

describe('admin reports', () => {
  it('loads the revenue report for the chosen range with a matching CSV link', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/reports/revenue': { body: { data: revenueReport() } },
    });
    renderRoute(REPORTS_PATH);

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Revenue' }, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByText('1 Oct 2026 – 7 Oct 2026', { exact: false })).toBeInTheDocument();
    expect(lastQuery(api, '/admin/reports/revenue')).toEqual({
      from: '2026-10-01',
      to: '2026-10-07',
      groupBy: 'day',
    });
    expect(screen.getByText('Gross sales (total)').nextSibling).toHaveTextContent('7,998');
    expect(screen.getByText('Net collected (total)').nextSibling).toHaveTextContent('6,998');
    const table = screen.getByRole('table', { name: 'Revenue by day' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(
      screen.getByRole('link', { name: /Download CSV ?of the Revenue report/ }),
    ).toHaveAttribute(
      'href',
      '/api/v1/admin/reports/revenue.csv?from=2026-10-01&to=2026-10-07&groupBy=day',
    );
    expect(screen.getByRole('link', { name: 'Revenue' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows a negative net for a period with more refunds than sales', async () => {
    const base = revenueReport();
    const refundsOnly = {
      grossSalesPaise: 0,
      capturedPayments: 0,
      refundsPaise: 100000,
      refundsProcessed: 1,
      netCollectedPaise: -100000,
      paidOrders: 0,
    };
    mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/reports/revenue': {
        body: {
          data: revenueReport({
            rows: [{ ...base.rows[0]!, ...refundsOnly }],
            totals: { ...base.totals, ...refundsOnly },
          }),
        },
      },
    });
    renderRoute(REPORTS_PATH);

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Revenue' }, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByText('Net collected (total)').nextSibling).toHaveTextContent('-₹1,000');
  });

  it('keeps the grouping and report type in the URL and the request', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/reports/revenue': { body: { data: revenueReport() } },
      'GET /admin/reports/students/activity': {
        body: {
          data: {
            range: { ...revenueReport().range, groupBy: 'week' },
            rows: [],
            totals: { activeLearners: 3, lessonsCompleted: 9, newStudents: 2 },
          },
        },
      },
    });
    const { router } = renderRoute(REPORTS_PATH);

    await userEvent.selectOptions(
      await screen.findByLabelText('Group by', {}, { timeout: 5000 }),
      'week',
    );
    await waitFor(() => expect(lastQuery(api, '/admin/reports/revenue').groupBy).toBe('week'));
    expect(router.state.location.search).toContain('groupBy=week');
    expect(
      screen.getByRole('link', { name: /Download CSV ?of the Revenue report/ }),
    ).toHaveAttribute(
      'href',
      '/api/v1/admin/reports/revenue.csv?from=2026-10-01&to=2026-10-07&groupBy=week',
    );

    await userEvent.click(screen.getByRole('link', { name: 'Student activity' }));
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Student activity' }),
    ).toBeInTheDocument();
    expect(router.state.location.search).toContain('report=activity');
    expect(lastQuery(api, '/admin/reports/students/activity')).toEqual({
      from: '2026-10-01',
      to: '2026-10-07',
      groupBy: 'week',
    });
    // No rows in the range: the totals still show, the table says so.
    expect(screen.getByText('Lessons completed (total)').nextSibling).toHaveTextContent('9');
    expect(screen.getByText('No data in this range')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Download CSV ?of the Student activity report/ }),
    ).toHaveAttribute(
      'href',
      '/api/v1/admin/reports/students/activity.csv?from=2026-10-01&to=2026-10-07&groupBy=week',
    );
  });

  it('sorts the course report through the URL; the CSV covers every page', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/reports/courses': {
        body: courseReport([
          courseReportRow(),
          courseReportRow({
            course: { id: 'course-2', title: 'Business Writing', slug: 'bw', status: 'DRAFT' },
          }),
        ]),
      },
    });
    const { router } = renderRoute(`${REPORTS_PATH}&report=courses&page=2`);

    const table = await screen.findByRole(
      'table',
      { name: 'Course popularity' },
      { timeout: 5000 },
    );
    expect(within(table).getByRole('link', { name: 'Spoken English' })).toHaveAttribute(
      'href',
      '/admin/courses/course-1',
    );
    expect(within(table).getByText('Draft')).toBeInTheDocument();
    expect(lastQuery(api, '/admin/reports/courses')).toEqual({
      from: '2026-10-01',
      to: '2026-10-07',
      sort: '-enrollments',
      page: '2',
      pageSize: '20',
    });

    await userEvent.selectOptions(screen.getByLabelText('Sort'), '-revenue');
    await waitFor(() =>
      expect(lastQuery(api, '/admin/reports/courses')).toMatchObject({ sort: '-revenue' }),
    );
    // A new sort starts again on page 1.
    expect(lastQuery(api, '/admin/reports/courses').page).toBeUndefined();
    expect(router.state.location.search).toContain('sort=-revenue');
    expect(router.state.location.search).not.toContain('page=');
    expect(
      screen.getByRole('link', { name: /Download CSV ?of the Course popularity report/ }),
    ).toHaveAttribute(
      'href',
      '/api/v1/admin/reports/courses.csv?from=2026-10-01&to=2026-10-07&sort=-revenue',
    );
  });

  it('shows the overall completion figures', async () => {
    mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/reports/completion': { body: completionReport() },
    });
    renderRoute(`${REPORTS_PATH}&report=completion`);

    const table = await screen.findByRole(
      'table',
      { name: 'Course completion' },
      { timeout: 5000 },
    );
    expect(within(table).getByText('40.5%')).toBeInTheDocument();
    expect(screen.getByText('Completion rate', { selector: 'span' }).nextSibling).toHaveTextContent(
      '25%',
    );
  });

  it('shows an error with a retry when a report fails to load', async () => {
    let fail = true;
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/reports/refunds': () =>
        fail
          ? apiErrorResponse(500, 'INTERNAL_ERROR', 'Boom')
          : {
              body: {
                data: {
                  ...revenueReport(),
                  rows: [],
                  totals: { refundsProcessed: 0, refundsPaise: 0, refundsFailed: 0 },
                  pendingNow: { count: 2, amountPaise: 50000 },
                },
              },
            },
    });
    renderRoute(`${REPORTS_PATH}&report=refunds`);

    expect(
      await screen.findByText("We couldn't load this report", {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: /Try again/ }));
    expect(
      await screen.findByText(/2 refunds are still waiting for the payment gateway/),
    ).toBeInTheDocument();
    expect(screen.getByText('No data in this range')).toBeInTheDocument();
    expect(api.callsTo('GET', '/admin/reports/refunds')).toHaveLength(2);
  });
});

describe('admin announcements', () => {
  it('lists announcements with their audience and delivery', async () => {
    mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/announcements': {
        body: paginated(
          [
            announcement(),
            announcement({
              id: 'ann-2',
              subject: 'Live session on Friday',
              course: { id: COURSE_ID, title: 'Spoken English' },
              recipientCount: 40,
              delivery: { queued: 0, sent: 40, failed: 0 },
            }),
          ],
          { pageSize: 20 },
        ),
      },
    });
    renderRoute('/admin/announcements');

    const table = await screen.findByRole('table', { name: 'Announcements' }, { timeout: 5000 });
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('New course launched');
    expect(rows[1]).toHaveTextContent('By Ravi Admin');
    expect(rows[1]).toHaveTextContent('All students');
    expect(rows[1]).toHaveTextContent('1,250');
    expect(rows[1]).toHaveTextContent('2 failed');
    expect(rows[2]).toHaveTextContent('Spoken English');
    expect(rows[2]).toHaveTextContent('40 sent');
  });

  it('shows an empty state that opens the composer', async () => {
    mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/announcements': { body: paginated([], { pageSize: 20 }) },
      'GET /admin/courses': { body: paginated([]) },
    });
    renderRoute('/admin/announcements');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Write the first one' }, { timeout: 5000 }),
    );
    expect(screen.getByRole('dialog', { name: 'New announcement' })).toBeInTheDocument();
  });

  it('checks the form, confirms the audience and sends the announcement', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/announcements': { body: paginated([], { pageSize: 20 }) },
      'GET /admin/courses': {
        body: paginated([adminCourse({ id: COURSE_ID, title: 'Spoken English' })]),
      },
      'POST /admin/announcements': {
        status: 201,
        body: {
          data: announcement({ recipientCount: 40, delivery: { queued: 40, sent: 0, failed: 0 } }),
        },
      },
    });
    renderRoute('/admin/announcements');

    await userEvent.click(
      await screen.findByRole('button', { name: 'New announcement' }, { timeout: 5000 }),
    );
    const dialog = screen.getByRole('dialog', { name: 'New announcement' });
    await userEvent.type(within(dialog).getByLabelText(/^Subject/), 'Hi');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Review and send' }));
    expect(await within(dialog).findByText('Subject is required')).toBeInTheDocument();
    expect(within(dialog).getByText('Message is required')).toBeInTheDocument();

    await userEvent.type(within(dialog).getByLabelText(/^Subject/), ' everyone');
    await userEvent.type(within(dialog).getByLabelText(/^Message/), '<p>Live class on Friday.</p>');
    await waitFor(() =>
      expect(
        within(dialog).getByRole('option', { name: 'Students of Spoken English' }),
      ).toBeInTheDocument(),
    );
    await userEvent.selectOptions(within(dialog).getByLabelText('Audience'), COURSE_ID);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Review and send' }));

    const confirm = await screen.findByRole('alertdialog', { name: 'Send this announcement?' });
    expect(confirm).toHaveTextContent('every student who can access “Spoken English” now');
    expect(api.callsTo('POST', '/admin/announcements')).toHaveLength(0);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Send announcement' }));

    expect(await screen.findByText('Announcement queued')).toBeInTheDocument();
    expect(
      screen.getByText('40 emails will be sent over the next few minutes.'),
    ).toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/announcements')[0]!.body).toEqual({
      courseId: COURSE_ID,
      subject: 'Hi everyone',
      bodyHtml: '<p>Live class on Friday.</p>',
    });
    await waitFor(() =>
      expect(
        screen.queryByRole('alertdialog', { name: 'Send this announcement?' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('cannot be left or sent again while a slow send is still running', async () => {
    let release: () => void = () => undefined;
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/announcements': { body: paginated([], { pageSize: 20 }) },
      'GET /admin/courses': { body: paginated([]) },
      // One outbox row per recipient: the answer can take a while.
      'POST /admin/announcements': () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 201, body: { data: announcement() } });
        }),
    });
    renderRoute('/admin/announcements');

    await userEvent.click(
      await screen.findByRole('button', { name: 'New announcement' }, { timeout: 5000 }),
    );
    const dialog = screen.getByRole('dialog', { name: 'New announcement' });
    await userEvent.type(within(dialog).getByLabelText(/^Subject/), 'Hi everyone');
    await userEvent.type(within(dialog).getByLabelText(/^Message/), '<p>Live class on Friday.</p>');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Review and send' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Send this announcement?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Send announcement' }));
    await waitFor(() => expect(api.callsTo('POST', '/admin/announcements')).toHaveLength(1));

    // Going back (to review and send it again) is not possible until the request settles.
    const back = within(confirm).getByRole('button', { name: 'Back to editing' });
    await waitFor(() => expect(back).toBeDisabled());
    await userEvent.click(back);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('alertdialog', { name: 'Send this announcement?' })).toBe(confirm);
    expect(screen.queryByRole('button', { name: 'Review and send' })).not.toBeInTheDocument();
    const sendButton = within(confirm).getByRole('button', { name: 'Send announcement' });
    expect(sendButton).toBeDisabled();
    await userEvent.click(sendButton);

    release();
    expect(await screen.findByText('Announcement queued')).toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/announcements')).toHaveLength(1);
  });
});
