import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiErrorResponse, mockApi, signedInAs, STUDENT, TEST_CSRF_TOKEN } from './helpers/api';
import { courseDetail } from './helpers/courses';
import { courseAccess, learnCourse, textLesson } from './helpers/learning';
import { renderRoute } from './helpers/render';

const FREE = courseDetail({ slug: 'free-course', pricePaise: 0, salePricePaise: null });

function courseApi(
  access: ReturnType<typeof courseAccess>,
  extra: Parameters<typeof mockApi>[0] = {},
  user = STUDENT,
  course = FREE,
) {
  return mockApi({
    ...signedInAs(user),
    [`GET /courses/${course.slug}`]: { body: { data: course } },
    'GET /me/courses/course-1/access': { body: { data: access } },
    ...extra,
  });
}

function enrollmentPanel() {
  return screen.getByRole('complementary', { name: 'Enrollment' });
}

describe('course page enrollment', () => {
  it('offers "Continue learning" to an enrolled student', async () => {
    courseApi(
      courseAccess({ enrolled: true, status: 'ACTIVE', expiresAt: '2027-01-01T00:00:00.000Z' }),
    );
    renderRoute('/courses/free-course');

    const link = await screen.findByRole('link', { name: 'Continue learning' });
    expect(link).toHaveAttribute('href', '/learn/course-1');
    expect(within(enrollmentPanel()).getByText(/You're enrolled · access until/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Enroll for free' })).not.toBeInTheDocument();
  });

  it('enrolls a verified student in a free course and opens the player', async () => {
    const api = courseApi(courseAccess(), {
      'POST /learn/courses/course-1/enroll-free': {
        status: 201,
        body: {
          data: {
            enrollment: {
              id: 'enr-1',
              courseId: 'course-1',
              source: 'FREE',
              status: 'ACTIVE',
              enrolledAt: '2026-10-26T09:00:00.000Z',
              expiresAt: null,
            },
          },
        },
      },
      'GET /learn/courses/course-1': { body: { data: learnCourse() } },
      'GET /learn/lessons/lesson-2': { body: { data: textLesson() } },
    });
    const { router } = renderRoute('/courses/free-course');

    await userEvent.click(await screen.findByRole('button', { name: 'Enroll for free' }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/learn/course-1/lessons/lesson-2'),
    );
    const post = api.callsTo('POST', '/learn/courses/course-1/enroll-free')[0]!;
    expect(post.headers.get('X-CSRF-Token')).toBe(TEST_CSRF_TOKEN);
    expect(await screen.findByText("You're enrolled")).toBeInTheDocument();
  });

  it('asks an unverified student to verify before enrolling for free', async () => {
    courseApi(courseAccess(), {}, { ...STUDENT, emailVerified: false });
    renderRoute('/courses/free-course');

    expect(await screen.findByRole('button', { name: 'Enroll for free' })).toBeDisabled();
    expect(screen.getByText(/Verify your email address to enroll/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Resend verification email' })).toBeInTheDocument();
  });

  it('enables free enrollment once the email is verified in another tab', async () => {
    let user = { ...STUDENT, emailVerified: false };
    courseApi(courseAccess(), { 'GET /auth/me': () => ({ body: { data: { user } } }) });
    renderRoute('/courses/free-course');

    expect(await screen.findByRole('button', { name: 'Enroll for free' })).toBeDisabled();
    // The emailed link verifies the address in another window; the student clicks back here.
    user = { ...STUDENT, emailVerified: true };
    fireEvent.focus(window);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Enroll for free' })).toBeEnabled(),
    );
    expect(screen.queryByText(/Verify your email address to enroll/)).not.toBeInTheDocument();
  });

  it('explains an ALREADY_ENROLLED answer and re-checks access', async () => {
    const api = courseApi(courseAccess(), {
      'POST /learn/courses/course-1/enroll-free': apiErrorResponse(
        409,
        'ALREADY_ENROLLED',
        'Already enrolled',
      ),
    });
    renderRoute('/courses/free-course');

    await userEvent.click(await screen.findByRole('button', { name: 'Enroll for free' }));
    expect(await screen.findByText('You are already enrolled in this course.')).toBeVisible();
    await waitFor(() => expect(api.callsTo('GET', '/me/courses/course-1/access')).toHaveLength(2));
  });

  it('explains REPURCHASE_NOT_ALLOWED from the server', async () => {
    courseApi(courseAccess(), {
      'POST /learn/courses/course-1/enroll-free': apiErrorResponse(
        409,
        'REPURCHASE_NOT_ALLOWED',
        'No repurchase',
      ),
    });
    renderRoute('/courses/free-course');

    await userEvent.click(await screen.findByRole('button', { name: 'Enroll for free' }));
    expect(
      await screen.findByText('Your access to this course has ended and it cannot be taken again.'),
    ).toBeVisible();
  });

  it('shows an ended enrollment without a way to enroll when repurchase is not allowed', async () => {
    courseApi(
      courseAccess({
        status: 'EXPIRED',
        expiresAt: '2026-01-01T00:00:00.000Z',
        canRepurchase: false,
      }),
    );
    renderRoute('/courses/free-course');

    expect(await screen.findByText('Your access has ended')).toBeVisible();
    expect(screen.getByText(/This course can't be taken again/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Enroll for free' })).not.toBeInTheDocument();
  });

  it('offers to enroll again when an expired course allows it', async () => {
    courseApi(courseAccess({ status: 'EXPIRED', canRepurchase: true }));
    renderRoute('/courses/free-course');

    expect(await screen.findByText(/Your progress is kept if you enroll again/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Enroll for free' })).toBeEnabled();
  });

  it('tells a student whose access was revoked', async () => {
    courseApi(courseAccess({ status: 'REVOKED', canRepurchase: false }));
    renderRoute('/courses/free-course');

    expect(await screen.findByText('Access removed')).toBeVisible();
    expect(screen.getByText(/Contact support/)).toBeVisible();
  });

  it('does not check access for visitors and links preview lessons to the player', async () => {
    const api = mockApi({ 'GET /courses/spoken-english': { body: { data: courseDetail() } } });
    renderRoute('/courses/spoken-english');

    const preview = await screen.findByRole('link', { name: 'Welcome' });
    expect(preview).toHaveAttribute(
      'href',
      '/learn/course-1/lessons/lesson-1?course=spoken-english',
    );
    // Non-preview lessons are not links.
    expect(screen.queryByRole('link', { name: 'Course notes' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Buy now for ₹2,999' })).toHaveAttribute(
      'href',
      `/login?next=${encodeURIComponent('/courses/spoken-english')}`,
    );
    expect(api.callsTo('GET', '/me/courses/course-1/access')).toHaveLength(0);
  });
});
