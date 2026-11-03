import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiErrorResponse, mockApi, signedInAs, STUDENT, TEST_CSRF_TOKEN } from './helpers/api';
import { paginated } from './helpers/courses';
import { dashboard, myCourse, ticket } from './helpers/learning';
import { renderRoute } from './helpers/render';

describe('student dashboard', () => {
  it('shows counts, the continue-learning card, recent lessons and purchases', async () => {
    mockApi({ ...signedInAs(STUDENT), 'GET /me/dashboard': { body: { data: dashboard() } } });
    renderRoute('/dashboard');

    expect(await screen.findByRole('heading', { level: 1, name: 'My learning' })).toBeVisible();
    expect(await screen.findByText('Active courses')).toBeInTheDocument();
    const tiles = screen.getByText('Open support tickets').closest('div')!;
    expect(within(tiles).getByText('3')).toBeInTheDocument();

    const card = screen.getByRole('region', { name: 'Continue learning' });
    expect(within(card).getByText(/Greetings · stopped at 1:15/)).toBeVisible();
    expect(within(card).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
    expect(within(card).getByRole('link', { name: 'Continue' })).toHaveAttribute(
      'href',
      '/learn/course-1/lessons/lesson-3?course=spoken-english',
    );

    const recent = screen.getByRole('region', { name: 'Recent lessons' });
    expect(within(recent).getByRole('link', { name: 'Greetings' })).toHaveAttribute(
      'href',
      '/learn/course-1/lessons/lesson-3',
    );
    const purchases = screen.getByRole('region', { name: 'Recent purchases' });
    expect(within(purchases).getByText('₹4,999')).toBeInTheDocument();
    expect(within(purchases).getByText('Paid')).toBeInTheDocument();
  });

  it('points a new student to the catalogue', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      'GET /me/dashboard': {
        body: {
          data: dashboard({
            counts: { activeCourses: 0, completedCourses: 0, inProgressCourses: 0, openTickets: 0 },
            continueLearning: null,
            recentLessons: [],
            recentPurchases: [],
          }),
        },
      },
    });
    renderRoute('/dashboard');

    expect(await screen.findByText('No courses yet')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Browse courses' })).toHaveAttribute(
      'href',
      '/courses',
    );
    expect(screen.getByText("You haven't bought anything yet.")).toBeVisible();
  });
});

describe('my courses', () => {
  it('lists progress, expiry and expired / revoked enrollments', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      'GET /me/courses': {
        body: {
          data: [
            myCourse({
              enrollment: {
                ...myCourse().enrollment,
                expiresAt: '2027-03-01T00:00:00.000Z',
              },
            }),
            myCourse({
              course: { ...myCourse().course, id: 'course-2', slug: 'ielts', title: 'IELTS Prep' },
              enrollment: {
                ...myCourse().enrollment,
                id: 'enr-2',
                courseId: 'course-2',
                status: 'EXPIRED',
                expiresAt: '2026-01-01T00:00:00.000Z',
              },
              canAccess: false,
              canRepurchase: true,
              progressPercent: 80,
            }),
            myCourse({
              course: { ...myCourse().course, id: 'course-3', slug: 'grammar', title: 'Grammar' },
              enrollment: { ...myCourse().enrollment, id: 'enr-3', status: 'REVOKED' },
              canAccess: false,
              canRepurchase: false,
              lastLesson: null,
            }),
          ],
        },
      },
    });
    renderRoute('/dashboard/courses');

    const active = (await screen.findByRole('heading', { name: 'Spoken English' })).closest('li')!;
    expect(within(active).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
    expect(within(active).getByText(/2 of 5/)).toBeInTheDocument();
    expect(within(active).getByText(/Access until/)).toBeInTheDocument();
    expect(within(active).getByRole('link', { name: 'Continue Spoken English' })).toHaveAttribute(
      'href',
      '/learn/course-1/lessons/lesson-3?course=spoken-english',
    );

    const expired = screen.getByRole('heading', { name: 'IELTS Prep' }).closest('li')!;
    expect(within(expired).getByText('Expired')).toBeInTheDocument();
    expect(within(expired).getByText(/Access ended on/)).toBeInTheDocument();
    expect(
      within(expired).getByRole('link', { name: 'Enroll again in IELTS Prep' }),
    ).toHaveAttribute('href', '/courses/ielts');

    const revoked = screen.getByRole('heading', { name: 'Grammar' }).closest('li')!;
    expect(within(revoked).getByText('Access removed')).toBeInTheDocument();
    expect(within(revoked).queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows an empty state before the first enrollment', async () => {
    mockApi({ ...signedInAs(STUDENT), 'GET /me/courses': { body: { data: [] } } });
    renderRoute('/dashboard/courses');

    expect(await screen.findByText("You haven't enrolled in a course yet")).toBeVisible();
  });
});

describe('purchase history', () => {
  it('shows an empty state until there are orders', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      'GET /me/orders': { body: paginated([], { pageSize: 20 }) },
    });
    renderRoute('/dashboard/purchases');

    expect(await screen.findByText('No purchases yet')).toBeVisible();
  });
});

describe('support tickets', () => {
  it('creates a ticket and opens its thread', async () => {
    const created = ticket();
    const api = mockApi({
      ...signedInAs(STUDENT),
      'GET /me/support-tickets': { body: paginated([], { pageSize: 20 }) },
      'POST /me/support-tickets': { status: 201, body: { data: created } },
      'GET /me/support-tickets/ticket-1': { body: { data: created } },
    });
    const { router } = renderRoute('/dashboard/support');

    expect(await screen.findByText('No tickets yet')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'New ticket' }));

    // Client-side validation first: nothing is sent.
    await userEvent.click(screen.getByRole('button', { name: 'Send ticket' }));
    expect(await screen.findByText('Subject must be at least 3 characters')).toBeVisible();
    expect(api.callsTo('POST', '/me/support-tickets')).toHaveLength(0);

    await userEvent.type(screen.getByLabelText(/Subject/), 'Video will not play');
    await userEvent.selectOptions(screen.getByLabelText('Topic'), 'TECHNICAL');
    await userEvent.type(screen.getByLabelText(/Message/), 'The first lesson shows an error.');
    await userEvent.click(screen.getByRole('button', { name: 'Send ticket' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard/support/ticket-1'));
    const post = api.callsTo('POST', '/me/support-tickets')[0]!;
    expect(post.body).toEqual({
      subject: 'Video will not play',
      category: 'TECHNICAL',
      message: 'The first lesson shows an error.',
    });
    expect(post.headers.get('X-CSRF-Token')).toBe(TEST_CSRF_TOKEN);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Video will not play' }),
    ).toBeVisible();
  });

  it('lists tickets and replies in a thread', async () => {
    const original = ticket({
      messages: [
        ...ticket().messages,
        {
          id: 'msg-2',
          body: 'Which browser are you using?',
          fromSupport: true,
          createdAt: '2026-10-26T10:00:00.000Z',
        },
      ],
      messageCount: 2,
    });
    const replied = {
      ...original,
      messageCount: 3,
      messages: [
        ...original.messages,
        {
          id: 'msg-3',
          body: 'Chrome on Android.',
          fromSupport: false,
          createdAt: original.createdAt,
        },
      ],
    };
    const api = mockApi({
      ...signedInAs(STUDENT),
      'GET /me/support-tickets': { body: paginated([original], { pageSize: 20 }) },
      'GET /me/support-tickets/ticket-1': { body: { data: original } },
      'POST /me/support-tickets/ticket-1/messages': { status: 201, body: { data: replied } },
    });
    renderRoute('/dashboard/support');

    const table = await screen.findByRole('table', { name: 'Your support tickets' });
    expect(within(table).getByText('Technical problem')).toBeInTheDocument();
    expect(within(table).getByText('Open')).toBeInTheDocument();
    await userEvent.click(within(table).getByRole('link', { name: 'Video will not play' }));

    const thread = await screen.findByRole('list', { name: 'Messages' });
    expect(within(thread).getByText(/^Support ·/)).toBeInTheDocument();
    expect(within(thread).getByText('Which browser are you using?')).toBeVisible();

    await userEvent.type(screen.getByLabelText(/Your reply/), 'Chrome on Android.');
    await userEvent.click(screen.getByRole('button', { name: 'Send reply' }));

    expect(await within(thread).findByText('Chrome on Android.')).toBeVisible();
    expect(api.callsTo('POST', '/me/support-tickets/ticket-1/messages')[0]!.body).toEqual({
      body: 'Chrome on Android.',
    });
    expect(screen.getByLabelText(/Your reply/)).toHaveValue('');
  });

  it('shows a not-found state for someone else’s ticket', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      'GET /me/support-tickets/other': apiErrorResponse(404, 'NOT_FOUND', 'Ticket not found.'),
    });
    renderRoute('/dashboard/support/other');

    expect(await screen.findByText("We couldn't find that ticket")).toBeVisible();
  });
});
