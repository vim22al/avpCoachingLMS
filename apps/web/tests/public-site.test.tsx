import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiErrorResponse, mockApi } from './helpers/api';
import { publicSite } from './helpers/admin';
import { courseCard, courseDetail, paginated } from './helpers/courses';
import { renderRoute } from './helpers/render';

const testimonial = {
  id: 'tst-1',
  authorName: 'Priya',
  authorTitle: 'Student, Pune',
  quote: 'I finally speak with confidence.',
  rating: 5,
  avatarUrl: null,
  avatarSrcSet: null,
  course: null,
};

describe('public home page', () => {
  it('renders the admin’s site content and featured courses in order', async () => {
    mockApi({
      'GET /site': {
        body: { data: publicSite({ featuredCourseIds: ['course-2', 'course-1'] }) },
      },
      'GET /courses': {
        body: paginated([
          courseCard({ id: 'course-1', title: 'Spoken English' }),
          courseCard({ id: 'course-2', slug: 'excel', title: 'Excel Basics' }),
          courseCard({ id: 'course-3', slug: 'other', title: 'Not featured' }),
        ]),
      },
      'GET /testimonials': { body: { data: [testimonial] } },
    });
    renderRoute('/');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Grow your career with Sunrise' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /See the courses/ })).toHaveAttribute(
      'href',
      '/courses',
    );
    expect(await screen.findByRole('heading', { name: 'Featured courses' })).toBeInTheDocument();
    const titles = (await screen.findAllByRole('heading', { level: 3 }))
      .map((heading) => heading.textContent)
      .filter((text) => text === 'Excel Basics' || text === 'Spoken English');
    expect(titles).toEqual(['Excel Basics', 'Spoken English']);
    expect(screen.queryByText('Not featured')).toBeNull();
    expect(screen.getByText('Learn anywhere')).toBeInTheDocument();
    expect(screen.getByText('Do I get lifetime access?')).toBeInTheDocument();
    expect(await screen.findByText(/I finally speak with confidence/)).toBeInTheDocument();
    // Footer and header use the site brand, contact and social links.
    expect(screen.getAllByText('Sunrise Academy').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'hello@sunrise.example' })).toHaveAttribute(
      'href',
      'mailto:hello@sunrise.example',
    );
    expect(screen.getByRole('link', { name: /YouTube/ })).toHaveAttribute(
      'href',
      'https://youtube.com/@sunrise',
    );
    expect(screen.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute(
      'href',
      '/p/privacy',
    );
    await waitFor(() => expect(document.title).toBe('Sunrise Academy'));
  });

  it('falls back to the defaults when the site content can’t load', async () => {
    mockApi({
      'GET /site': apiErrorResponse(500, 'INTERNAL_ERROR', 'Boom'),
      'GET /courses': { body: paginated([courseCard()]) },
    });
    renderRoute('/');

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Learn practical skills at your own pace',
      }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Latest courses' })).toBeInTheDocument();
    expect(await screen.findByText('Spoken English')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Frequently asked questions' })).toBeNull();
    expect(document.title).toBe('AVP Learning');
  });
});

describe('CMS pages', () => {
  it('renders a published page with its SEO title', async () => {
    mockApi({
      'GET /pages/about': {
        body: {
          data: {
            slug: 'about',
            title: 'About us',
            bodyHtml: '<p>We teach <strong>practical</strong> skills.</p>',
            seoTitle: 'About AVP',
            seoDescription: 'Who we are',
            updatedAt: '2026-11-01T09:00:00.000Z',
          },
        },
      },
    });
    renderRoute('/about');

    expect(await screen.findByRole('heading', { level: 1, name: 'About us' })).toBeInTheDocument();
    expect(screen.getByText('practical')).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('About AVP | AVP Learning'));
  });

  it('shows not found for an unpublished page', async () => {
    mockApi({ 'GET /pages/terms': apiErrorResponse(404, 'NOT_FOUND', 'Page not found') });
    renderRoute('/p/terms');

    expect(await screen.findByText("We couldn't find that page")).toBeInTheDocument();
  });
});

describe('contact form', () => {
  it('sends the message and hides the honeypot from people', async () => {
    const api = mockApi({ 'POST /contact': { status: 204 } });
    renderRoute('/contact');

    await userEvent.type(await screen.findByLabelText(/^Your name/), 'Asha');
    await userEvent.type(screen.getByLabelText(/^Email/), 'asha@example.com');
    await userEvent.type(screen.getByLabelText(/^Subject/), 'Group discount');
    await userEvent.type(screen.getByLabelText(/^Message/), 'Do you offer group pricing?');
    // The spam trap is not reachable by role (aria-hidden) or by Tab.
    expect(screen.queryByRole('textbox', { name: /leave this field empty/i })).toBeNull();
    const trap = document.querySelector<HTMLInputElement>('input[name="website"]');
    expect(trap).toHaveAttribute('tabindex', '-1');
    await userEvent.click(screen.getByRole('button', { name: 'Send message' }));

    expect(await screen.findByText('Thanks — your message is on its way')).toBeInTheDocument();
    expect(api.callsTo('POST', '/contact')[0]!.body).toEqual({
      name: 'Asha',
      email: 'asha@example.com',
      subject: 'Group discount',
      message: 'Do you offer group pricing?',
      website: '',
    });
  });

  it('checks the fields first', async () => {
    const api = mockApi();
    renderRoute('/contact');

    await userEvent.click(await screen.findByRole('button', { name: 'Send message' }));
    expect(await screen.findByText('Message is required')).toBeInTheDocument();
    expect(api.callsTo('POST', '/contact')).toHaveLength(0);
  });
});

describe('newsletter form', () => {
  it('signs a visitor up from the footer', async () => {
    const api = mockApi({ 'POST /leads': { status: 204 } });
    renderRoute('/contact');

    const footer = await screen.findByRole('contentinfo');
    await userEvent.type(
      within(footer).getByLabelText('Get news about new courses'),
      'new@example.com',
    );
    await userEvent.click(within(footer).getByRole('button', { name: 'Sign up' }));

    expect(await within(footer).findByText('Thanks for signing up')).toBeInTheDocument();
    expect(api.callsTo('POST', '/leads')[0]!.body).toEqual({
      email: 'new@example.com',
      website: '',
    });
  });
});

describe('course testimonials', () => {
  it('shows the course’s testimonials on its page', async () => {
    const api = mockApi({
      'GET /courses/spoken-english': { body: { data: courseDetail() } },
      'GET /testimonials': { body: { data: [testimonial] } },
    });
    renderRoute('/courses/spoken-english');

    expect(await screen.findByRole('heading', { name: 'What students say' })).toBeInTheDocument();
    expect(api.callsTo('GET', '/testimonials')[0]!.query.get('courseId')).toBe('course-1');
  });
});
