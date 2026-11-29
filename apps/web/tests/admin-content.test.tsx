import { SITE_DEFAULTS, type AdminPage } from '@avp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ADMIN, apiErrorResponse, mockApi, signedInAs } from './helpers/api';
import { adminPage, adminSite, adminTestimonial } from './helpers/admin';
import { adminCourse, paginated } from './helpers/courses';
import { renderRoute } from './helpers/render';

describe('admin website content', () => {
  it('saves only the sections that changed', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/site': { body: { data: adminSite() } },
      'PUT /admin/site': (call) => ({
        body: {
          data: adminSite({
            content: { ...SITE_DEFAULTS, ...(call.body as Partial<typeof SITE_DEFAULTS>) },
          }),
        },
      }),
    });
    renderRoute('/admin/content');

    const name = await screen.findByLabelText(/^Name/, {}, { timeout: 5000 });
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await userEvent.clear(name);
    await userEvent.type(name, 'Sunrise Academy');
    await userEvent.click(screen.getByRole('button', { name: 'Add question' }));
    await userEvent.type(screen.getByLabelText(/^Question 1/), 'Is there a refund?');
    await userEvent.type(screen.getByLabelText(/^Answer 1/), 'Yes, within 7 days.');
    expect(screen.getByText('Unsaved: Brand, FAQs')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Website content saved')).toBeInTheDocument();
    expect(api.callsTo('PUT', '/admin/site')[0]!.body).toEqual({
      brand: { name: 'Sunrise Academy', tagline: SITE_DEFAULTS.brand.tagline },
      faqs: [{ question: 'Is there a refund?', answer: 'Yes, within 7 days.' }],
    });
    expect(screen.getByText('All changes saved')).toBeInTheDocument();
  });

  it('checks a section before sending it', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/site': { body: { data: adminSite() } },
    });
    renderRoute('/admin/content');

    const label = await screen.findByLabelText('Button text', {}, { timeout: 5000 });
    await userEvent.clear(label);
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(
      await screen.findByText('Give the button both a text and a link (or neither)'),
    ).toBeInTheDocument();
    expect(api.callsTo('PUT', '/admin/site')).toHaveLength(0);
  });

  it('orders and saves the featured courses', async () => {
    const featured = [
      {
        id: 'course-1',
        title: 'Spoken English',
        slug: 'spoken-english',
        status: 'PUBLISHED' as const,
        visibility: 'PUBLIC' as const,
        shownPublicly: true,
      },
    ];
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/site': { body: { data: adminSite({ featuredCourses: featured }) } },
      'GET /admin/courses': {
        body: paginated([
          adminCourse({ id: 'course-1', title: 'Spoken English', status: 'PUBLISHED' }),
          adminCourse({ id: 'course-2', title: 'Excel Basics', status: 'PUBLISHED' }),
          adminCourse({
            id: 'course-3',
            title: 'Hidden Course',
            status: 'PUBLISHED',
            visibility: 'UNLISTED',
          }),
        ]),
      },
      'PUT /admin/site/featured-courses': {
        body: { data: adminSite({ featuredCourses: featured }) },
      },
    });
    renderRoute('/admin/content/featured');

    const add = await screen.findByLabelText('Add a course', {}, { timeout: 5000 });
    expect(within(add).queryByRole('option', { name: 'Hidden Course' })).toBeNull();
    await userEvent.selectOptions(add, 'course-2');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await userEvent.click(screen.getByRole('button', { name: 'Move Excel Basics up' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save featured courses' }));

    expect(await screen.findByText('Featured courses saved')).toBeInTheDocument();
    expect(api.callsTo('PUT', '/admin/site/featured-courses')[0]!.body).toEqual({
      courseIds: ['course-2', 'course-1'],
    });
  });

  it('creates and publishes a page', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/pages': { body: { data: [] } },
      'POST /admin/pages': (call) => ({
        status: 201,
        body: { data: adminPage(call.body as Partial<AdminPage>) },
      }),
    });
    renderRoute('/admin/content/pages');

    await userEvent.click(
      await screen.findByRole('link', { name: 'Create “privacy”' }, { timeout: 5000 }),
    );
    const slug = await screen.findByLabelText(/^Address/);
    expect(slug).toHaveValue('privacy');
    await userEvent.type(screen.getByLabelText(/^Title/), 'Privacy policy');
    await userEvent.type(screen.getByLabelText(/^Content/), '<p>We keep little data.</p>');
    await userEvent.click(screen.getByLabelText(/^Published/));
    await userEvent.click(screen.getByRole('button', { name: 'Create page' }));

    expect(await screen.findByText('Page created')).toBeInTheDocument();
    // The create-only call: never PUT, which would replace a page someone else just made.
    expect(api.callsTo('POST', '/admin/pages')[0]!.body).toEqual({
      slug: 'privacy',
      title: 'Privacy policy',
      bodyHtml: '<p>We keep little data.</p>',
      seoTitle: null,
      seoDescription: null,
      isPublished: true,
    });
    expect(api.calls.filter((call) => call.method === 'PUT')).toHaveLength(0);
    // The new page opens in the editor (the address can no longer change).
    await waitFor(() => expect(screen.getByLabelText(/^Address/)).toBeDisabled());
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeInTheDocument();
  });

  it('shows a taken address on the address field instead of replacing that page', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'POST /admin/pages': apiErrorResponse(
        409,
        'CONFLICT',
        'A page with this address already exists.',
        { details: [{ path: 'slug', message: 'A page with this address already exists' }] },
      ),
    });
    renderRoute('/admin/content/pages/new?slug=about');

    const slug = await screen.findByLabelText(/^Address/, {}, { timeout: 5000 });
    await userEvent.type(screen.getByLabelText(/^Title/), 'About us');
    await userEvent.click(screen.getByRole('button', { name: 'Create page' }));

    expect(
      await screen.findByText('A page with this address already exists. Choose another address.'),
    ).toBeInTheDocument();
    expect(slug).toHaveAttribute('aria-invalid', 'true');
    // Only on the field, not repeated above the form.
    expect(screen.queryByText('A page with this address already exists.')).not.toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/pages')).toHaveLength(1);
    expect(api.calls.filter((call) => call.method === 'PUT')).toHaveLength(0);
    expect(screen.queryByText('Page created')).not.toBeInTheDocument();
  });

  it('saves changes to an existing page with PUT', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/pages/about': { body: { data: adminPage() } },
      'PUT /admin/pages/about': (call) => ({
        body: { data: adminPage(call.body as Partial<AdminPage>) },
      }),
    });
    renderRoute('/admin/content/pages/about');

    const title = await screen.findByLabelText(/^Title/, {}, { timeout: 5000 });
    expect(screen.getByLabelText(/^Address/)).toBeDisabled();
    await userEvent.clear(title);
    await userEvent.type(title, 'About the academy');
    await userEvent.click(screen.getByRole('button', { name: 'Save page' }));

    expect(await screen.findByText('Page saved')).toBeInTheDocument();
    expect(api.callsTo('PUT', '/admin/pages/about')[0]!.body).toEqual({
      title: 'About the academy',
      bodyHtml: '<p>We teach.</p>',
      seoTitle: null,
      seoDescription: null,
      isPublished: false,
    });
    expect(api.callsTo('POST', '/admin/pages')).toHaveLength(0);
  });

  describe('logging out from the page editor', () => {
    function editorApi() {
      let signedIn = true;
      return mockApi({
        'GET /auth/me': () => ({ body: { data: { user: signedIn ? ADMIN : null } } }),
        'POST /auth/logout': () => {
          signedIn = false;
          return { status: 204 };
        },
        'GET /admin/pages/about': { body: { data: adminPage() } },
      });
    }

    async function clickLogOut() {
      await userEvent.click(screen.getByRole('button', { name: `${ADMIN.name} account menu` }));
      await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
    }

    it('asks first with unsaved changes, and sends nothing unless the admin leaves', async () => {
      const api = editorApi();
      const { router } = renderRoute('/admin/content/pages/about');
      await userEvent.type(
        await screen.findByLabelText(/^Title/, {}, { timeout: 5000 }),
        ' (draft)',
      );

      // Staying: still signed in, on the page, with the edits.
      await clickLogOut();
      let dialog = await screen.findByRole('alertdialog', { name: 'Leave without saving?' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(api.callsTo('POST', '/auth/logout')).toHaveLength(0);
      expect(router.state.location.pathname).toBe('/admin/content/pages/about');
      expect(screen.getByLabelText(/^Title/)).toHaveValue('About us (draft)');

      // Leaving: logged out and taken home, without being asked a second time.
      await clickLogOut();
      dialog = await screen.findByRole('alertdialog', { name: 'Leave without saving?' });
      expect(api.callsTo('POST', '/auth/logout')).toHaveLength(0);
      await userEvent.click(within(dialog).getByRole('button', { name: 'Leave without saving' }));
      expect(await screen.findByText('You have logged out')).toBeInTheDocument();
      expect(api.callsTo('POST', '/auth/logout')).toHaveLength(1);
      expect(router.state.location.pathname).toBe('/');
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('logs out at once when nothing is unsaved', async () => {
      const api = editorApi();
      const { router } = renderRoute('/admin/content/pages/about');
      await screen.findByLabelText(/^Title/, {}, { timeout: 5000 });

      await clickLogOut();
      expect(await screen.findByText('You have logged out')).toBeInTheDocument();
      expect(api.callsTo('POST', '/auth/logout')).toHaveLength(1);
      expect(router.state.location.pathname).toBe('/');
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
  });

  it('reorders testimonials', async () => {
    const list = [
      adminTestimonial({ id: 'tst-1', authorName: 'Ravi', position: 0 }),
      adminTestimonial({ id: 'tst-2', authorName: 'Meera', position: 1 }),
    ];
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/testimonials': { body: paginated(list, { pageSize: 100 }) },
      'PUT /admin/testimonials/order': { body: { data: [list[1], list[0]] } },
    });
    renderRoute('/admin/content/testimonials');

    await userEvent.click(
      await screen.findByRole(
        'button',
        { name: 'Move testimonial from Meera up' },
        { timeout: 5000 },
      ),
    );
    await waitFor(() =>
      expect(api.callsTo('PUT', '/admin/testimonials/order')[0]?.body).toEqual({
        testimonialIds: ['tst-2', 'tst-1'],
      }),
    );
    const items = within(screen.getByRole('list', { name: 'Testimonials' })).getAllByRole(
      'listitem',
    );
    expect(items[0]).toHaveTextContent('Meera');
  });
});
