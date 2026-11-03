import { MAX_PAGE } from '@avp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiErrorResponse, mockApi, signedInAs, STUDENT } from './helpers/api';
import { courseCard, courseDetail, paginated } from './helpers/courses';
import { renderRoute } from './helpers/render';

const CATEGORIES = [
  { id: 'cat-1', name: 'Languages', slug: 'languages' },
  { id: 'cat-2', name: 'Business', slug: 'business' },
];

describe('course list page', () => {
  it('renders course cards with price, sale price and lazy responsive thumbnails', async () => {
    mockApi({
      'GET /courses': { body: paginated([courseCard()]) },
      'GET /categories': { body: { data: CATEGORIES } },
    });
    renderRoute('/courses');

    const link = await screen.findByRole('link', { name: 'Spoken English' });
    expect(link).toHaveAttribute('href', '/courses/spoken-english');
    const card = link.closest('article')!;
    expect(within(card).getByText('₹2,999')).toBeInTheDocument();
    expect(within(card).getByText('₹4,999')).toHaveClass('line-through');
    expect(within(card).getByText(/12 lessons · 1 h 15 min/)).toBeInTheDocument();

    const image = card.querySelector('img')!;
    expect(image).toHaveAttribute('loading', 'lazy');
    expect(image).toHaveAttribute('width', '640');
    expect(image).toHaveAttribute('height', '360');
    expect(image.getAttribute('srcset')).toContain('320w');
    expect(screen.getByRole('status')).toHaveTextContent('1 course');
    expect(document.title).toBe('Courses | AVP Learning');
  });

  it('shows an empty state with a way to clear filters', async () => {
    mockApi({
      'GET /courses': { body: paginated([]) },
      'GET /categories': { body: { data: CATEGORIES } },
    });
    renderRoute('/courses?q=zzz');

    expect(await screen.findByText('No courses match your search')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Clear filters' })).toHaveAttribute('href', '/courses');
  });

  it('shows an error state with retry', async () => {
    mockApi({
      'GET /courses': apiErrorResponse(500, 'INTERNAL_ERROR', 'Boom'),
      'GET /categories': { body: { data: CATEGORIES } },
    });
    renderRoute('/courses');

    expect(await screen.findByText("We couldn't load the courses")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('reads filters from the URL and writes changes back to it', async () => {
    const api = mockApi({
      'GET /courses': (call) => ({
        body: paginated([courseCard()], {
          page: Number(call.query.get('page') ?? 1),
          total: 30,
          totalPages: 3,
        }),
      }),
      'GET /categories': { body: { data: CATEGORIES } },
    });
    const { router } = renderRoute('/courses?q=english&category=languages&sort=price&page=2');

    await screen.findByRole('link', { name: 'Spoken English' });
    const first = api.callsTo('GET', '/courses')[0]!;
    expect(Object.fromEntries(first.query)).toEqual({
      q: 'english',
      category: 'languages',
      sort: 'price',
      page: '2',
      pageSize: '12',
    });
    expect(screen.getByRole('searchbox', { name: 'Search courses' })).toHaveValue('english');
    await waitFor(() => expect(screen.getByLabelText('Category')).toHaveValue('languages'));
    expect(screen.getByLabelText('Sort by')).toHaveValue('price');
    expect(screen.getByRole('link', { name: /Next/ })).toHaveAttribute(
      'href',
      '/courses?q=english&category=languages&sort=price&page=3',
    );

    // Changing a filter updates the URL and goes back to page 1.
    await userEvent.selectOptions(screen.getByLabelText('Category'), 'business');
    await waitFor(() =>
      expect(router.state.location.search).toBe('?q=english&category=business&sort=price'),
    );
    await waitFor(() =>
      expect(api.callsTo('GET', '/courses').at(-1)!.query.get('category')).toBe('business'),
    );

    const search = screen.getByRole('searchbox', { name: 'Search courses' });
    await userEvent.clear(search);
    await userEvent.type(search, 'ielts{Enter}');
    await waitFor(() =>
      expect(router.state.location.search).toBe('?q=ielts&category=business&sort=price'),
    );

    await userEvent.selectOptions(screen.getByLabelText('Sort by'), 'newest');
    await waitFor(() => expect(router.state.location.search).toBe('?q=ielts&category=business'));
  });
});

describe('course detail page', () => {
  it('renders the course with its curriculum, previews and FAQs', async () => {
    mockApi({ 'GET /courses/spoken-english': { body: { data: courseDetail() } } });
    renderRoute('/courses/spoken-english');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Spoken English' }),
    ).toBeInTheDocument();
    expect(document.title).toBe('Spoken English | AVP Learning');
    expect(document.querySelector('meta[name="description"]')).toHaveAttribute(
      'content',
      'Speak with confidence.',
    );
    expect(screen.getByText('Lifetime access')).toBeInTheDocument();
    expect(screen.getByText('Hold a conversation')).toBeInTheDocument();
    expect(screen.getByText('practical')).toContainHTML('strong');

    // First section open, second collapsed; both show lesson counts.
    const first = screen.getByRole('button', { name: /Getting started/ });
    const second = screen.getByRole('button', { name: /Everyday conversations/ });
    expect(first).toHaveAttribute('aria-expanded', 'true');
    expect(first).toHaveTextContent('2 lessons · 2 min');
    expect(second).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Welcome')).toBeVisible();
    expect(screen.getByText('1:35')).toBeInTheDocument();
    expect(screen.getAllByText('Preview').length).toBeGreaterThan(0);
    expect(screen.getByText('Greetings')).not.toBeVisible();

    await userEvent.click(second);
    expect(second).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Greetings')).toBeVisible();

    expect(screen.getByText('Is there a certificate?')).toBeInTheDocument();
  });

  it('links the buy button to checkout without sending anything', async () => {
    const api = mockApi({
      ...signedInAs(STUDENT),
      'GET /courses/spoken-english': { body: { data: courseDetail() } },
      'GET /me/courses/course-1/access': {
        body: { data: { enrolled: false, status: null, expiresAt: null, canRepurchase: true } },
      },
    });
    renderRoute('/courses/spoken-english');

    expect(await screen.findByRole('link', { name: 'Buy now for ₹2,999' })).toHaveAttribute(
      'href',
      '/checkout/spoken-english',
    );
    expect(api.calls.filter((call) => call.method !== 'GET')).toHaveLength(0);
  });

  it('sends visitors to log in before enrolling in a free course', async () => {
    mockApi({
      'GET /courses/free-course': {
        body: { data: courseDetail({ slug: 'free-course', pricePaise: 0, salePricePaise: null }) },
      },
    });
    renderRoute('/courses/free-course');

    expect(await screen.findByRole('link', { name: 'Enroll for free' })).toHaveAttribute(
      'href',
      `/login?next=${encodeURIComponent('/courses/free-course')}`,
    );
  });

  it('shows a 404 page for an unknown slug', async () => {
    mockApi({
      'GET /courses/nope': apiErrorResponse(404, 'NOT_FOUND', 'Course not found'),
    });
    renderRoute('/courses/nope');

    expect(await screen.findByText("We couldn't find that course")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Browse all courses' })).toHaveAttribute(
      'href',
      '/courses',
    );
    expect(document.title).toBe('Course not found | AVP Learning');
  });
});

describe('course list page URL edge cases', () => {
  it('drops a malformed category slug instead of failing to load', async () => {
    const api = mockApi({
      'GET /courses': { body: paginated([courseCard()]) },
      'GET /categories': { body: { data: CATEGORIES } },
    });
    renderRoute('/courses?category=web_dev');

    expect(await screen.findByRole('link', { name: 'Spoken English' })).toBeInTheDocument();
    expect(api.callsTo('GET', '/courses')[0]!.query.has('category')).toBe(false);
    expect(screen.getByLabelText('Category')).toHaveValue('');
  });

  it('caps a huge page number at the API maximum', async () => {
    const api = mockApi({
      'GET /courses': { body: paginated([courseCard()]) },
      'GET /categories': { body: { data: CATEGORIES } },
    });
    renderRoute('/courses?page=100000000000000');

    await screen.findByRole('link', { name: 'Spoken English' });
    expect(api.callsTo('GET', '/courses')[0]!.query.get('page')).toBe(String(MAX_PAGE));
  });

  it('offers a way back from a page past the end', async () => {
    mockApi({
      'GET /courses': { body: paginated([], { page: 5, total: 14, totalPages: 2 }) },
      'GET /categories': { body: { data: CATEGORIES } },
    });
    renderRoute('/courses?page=5');

    expect(await screen.findByText('This page is empty')).toBeInTheDocument();
    expect(screen.queryByText('No courses published yet')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the last page' })).toHaveAttribute(
      'href',
      '/courses?page=2',
    );
  });
});
