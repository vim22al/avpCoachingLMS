import { THUMBNAIL_MAX_BYTES } from '@avp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ADMIN, apiErrorResponse, mockApi, signedInAs, TEST_CSRF_TOKEN } from './helpers/api';
import {
  adminCategory,
  adminCourse,
  adminLesson,
  adminSection,
  paginated,
} from './helpers/courses';
import { renderRoute } from './helpers/render';

const COURSE_PATH = '/admin/courses/course-1';
const CATEGORY_ID = '0b9b6f0e-6a43-4c8e-9a51-1f1d2c3b4a5d';

function editorApi(course = adminCourse(), extra: Parameters<typeof mockApi>[0] = {}) {
  return mockApi({
    ...signedInAs(ADMIN),
    [`GET ${COURSE_PATH}`]: { body: { data: course } },
    'GET /admin/categories': { body: { data: [adminCategory({ id: CATEGORY_ID })] } },
    ...extra,
  });
}

describe('admin course list', () => {
  it('lists courses and keeps the status filter and search in the URL', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/courses': {
        body: paginated([adminCourse({ status: 'PUBLISHED', sectionCount: 2, lessonCount: 5 })]),
      },
    });
    const { router } = renderRoute('/admin/courses?status=PUBLISHED');

    const table = await screen.findByRole('table', { name: 'Courses' });
    expect(within(table).getByRole('link', { name: 'Spoken English' })).toHaveAttribute(
      'href',
      COURSE_PATH,
    );
    expect(within(table).getByText('Published')).toBeInTheDocument();
    expect(within(table).getByText('₹4,999')).toBeInTheDocument();
    expect(api.callsTo('GET', '/admin/courses')[0]!.query.get('status')).toBe('PUBLISHED');
    expect(screen.getByLabelText('Status')).toHaveValue('PUBLISHED');

    await userEvent.selectOptions(screen.getByLabelText('Status'), 'DRAFT');
    await waitFor(() => expect(router.state.location.search).toBe('?status=DRAFT'));
    await userEvent.type(screen.getByRole('searchbox'), 'english{Enter}');
    await waitFor(() => expect(router.state.location.search).toBe('?status=DRAFT&q=english'));
    await waitFor(() =>
      expect(Object.fromEntries(api.callsTo('GET', '/admin/courses').at(-1)!.query)).toMatchObject({
        status: 'DRAFT',
        q: 'english',
      }),
    );
  });

  it('creates a draft and opens its editor', async () => {
    const created = adminCourse({ id: 'course-new', title: 'Business Writing' });
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/courses': { body: paginated([]) },
      'POST /admin/courses': { status: 201, body: { data: created } },
      'GET /admin/courses/course-new': { body: { data: created } },
      'GET /admin/categories': { body: { data: [] } },
    });
    const { router } = renderRoute('/admin/courses');

    expect(await screen.findByText('No courses yet')).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'New course' })[0]!);
    const dialog = screen.getByRole('dialog', { name: 'New course' });
    await userEvent.type(within(dialog).getByLabelText(/Title/), 'Business Writing');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/courses/course-new'));
    const post = api.callsTo('POST', '/admin/courses')[0]!;
    expect(post.body).toEqual({ title: 'Business Writing' });
    expect(post.headers.get('X-CSRF-Token')).toBe(TEST_CSRF_TOKEN);
  });
});

describe('admin course editor', () => {
  it('sends only changed fields, with rupees converted to paise', async () => {
    const api = editorApi(adminCourse(), {
      [`PATCH ${COURSE_PATH}`]: (call) => ({
        body: { data: adminCourse(call.body as object) },
      }),
    });
    renderRoute(COURSE_PATH);

    const price = await screen.findByLabelText(/^Price/);
    expect(price).toHaveValue('4999');
    await userEvent.clear(price);
    await userEvent.type(price, '2,499.50');
    await userEvent.type(screen.getByLabelText(/^Sale price/), '1999');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Languages' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Course saved')).toBeInTheDocument();
    expect(api.callsTo('PATCH', COURSE_PATH)[0]!.body).toEqual({
      pricePaise: 249950,
      salePricePaise: 199900,
      categoryIds: [CATEGORY_ID],
    });
  });

  it('shows a client-side error for an unreadable price without sending anything', async () => {
    const api = editorApi();
    renderRoute(COURSE_PATH);

    const price = await screen.findByLabelText(/^Price/);
    await userEvent.clear(price);
    await userEvent.type(price, '12.345');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Enter an amount in rupees, e.g. 499 or 499.50')).toBeVisible();
    await waitFor(() => expect(price).toHaveFocus());
    expect(api.callsTo('PATCH', COURSE_PATH)).toHaveLength(0);
  });

  it('shows VALIDATION_ERROR details next to the matching fields', async () => {
    editorApi(adminCourse(), {
      [`PATCH ${COURSE_PATH}`]: apiErrorResponse(400, 'VALIDATION_ERROR', 'Invalid request', {
        details: [
          { path: 'slug', message: 'Use lowercase letters, numbers and hyphens' },
          { path: 'learningOutcomes.0', message: 'Too long' },
        ],
      }),
    });
    renderRoute(COURSE_PATH);

    const slug = await screen.findByLabelText(/URL slug/);
    await userEvent.clear(slug);
    await userEvent.type(slug, 'new-slug');
    await userEvent.click(screen.getByRole('button', { name: 'Add outcome' }));
    await userEvent.type(screen.getByLabelText('Outcome 1'), 'Something long');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Use lowercase letters, numbers and hyphens')).toBeVisible();
    expect(slug).toHaveAttribute('aria-invalid', 'true');
    expect(slug).toHaveAccessibleDescription(
      expect.stringContaining('Use lowercase letters, numbers and hyphens'),
    );
    expect(screen.getByLabelText('Outcome 1')).toHaveAccessibleDescription('Too long');
  });

  it('shows a taken slug (409 CONFLICT) on the slug field', async () => {
    editorApi(adminCourse(), {
      [`PATCH ${COURSE_PATH}`]: apiErrorResponse(409, 'CONFLICT', 'That slug is already in use'),
    });
    renderRoute(COURSE_PATH);

    const slug = await screen.findByLabelText(/URL slug/);
    await userEvent.clear(slug);
    await userEvent.type(slug, 'taken');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('That slug is already in use')).toBeVisible();
    expect(slug).toHaveAttribute('aria-invalid', 'true');
  });

  it('lists every unmet rule when publishing is refused (409)', async () => {
    const api = editorApi(
      adminCourse({ publishIssues: [{ path: 'lessons', message: 'Add a published lesson' }] }),
      {
        [`POST ${COURSE_PATH}/publish`]: apiErrorResponse(
          409,
          'PUBLISH_REQUIREMENTS_NOT_MET',
          'The course cannot be published yet',
          {
            details: [
              { path: 'shortDescription', message: 'Add a short description' },
              { path: 'lessons', message: 'Add at least one published lesson' },
            ],
          },
        ),
      },
    );
    renderRoute(COURSE_PATH);

    // The live checklist from the course response.
    expect(await screen.findByText('Add a published lesson')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Publish this course?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));

    const alert = await screen.findByRole('alert', { name: '' });
    expect(alert).toHaveTextContent("The course can't be published yet");
    const items = within(alert).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Add a short description',
      'Add at least one published lesson',
    ]);
    expect(api.callsTo('POST', `${COURSE_PATH}/publish`)).toHaveLength(1);
  });

  it('explains why a course with financial history cannot be deleted', async () => {
    editorApi(adminCourse(), {
      [`DELETE ${COURSE_PATH}`]: apiErrorResponse(409, 'HAS_FINANCIAL_HISTORY', 'Has history'),
    });
    renderRoute(COURSE_PATH);

    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete this course permanently?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    expect(
      await within(dialog).findByText(/has orders, enrollments or student progress/),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Archive it instead/)).toBeInTheDocument();
  });

  it('rejects an oversized or non-image thumbnail before uploading', async () => {
    const api = editorApi();
    renderRoute(COURSE_PATH);
    const user = userEvent.setup({ applyAccept: false });

    const input = await screen.findByLabelText('Choose an image');
    const big = new File([new Uint8Array(THUMBNAIL_MAX_BYTES + 1)], 'big.png', {
      type: 'image/png',
    });
    await user.upload(input, big);
    expect(await screen.findByText('The image must be 5 MB or smaller.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upload thumbnail' })).not.toBeInTheDocument();

    const pdf = new File(['%PDF-1.4'], 'notes.pdf', { type: 'application/pdf' });
    await user.upload(screen.getByLabelText('Choose an image'), pdf);
    expect(await screen.findByText('Choose a PNG, JPEG or WebP image.')).toBeInTheDocument();

    expect(api.callsTo('POST', `${COURSE_PATH}/thumbnail`)).toHaveLength(0);
  });

  it('uploads a valid thumbnail as multipart form data', async () => {
    const api = editorApi(adminCourse(), {
      [`POST ${COURSE_PATH}/thumbnail`]: {
        body: { data: adminCourse({ thumbnailUrl: '/api/v1/media/thumbnails/x-640.webp' }) },
      },
    });
    renderRoute(COURSE_PATH);

    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'cover.png', {
      type: 'image/png',
    });
    await userEvent.upload(await screen.findByLabelText('Choose an image'), png);
    await userEvent.click(screen.getByRole('button', { name: 'Upload thumbnail' }));

    expect(await screen.findByText('Thumbnail updated')).toBeInTheDocument();
    const body = api.callsTo('POST', `${COURSE_PATH}/thumbnail`)[0]!.body as FormData;
    expect((body.get('file') as File).name).toBe('cover.png');
  });
});

describe('curriculum builder', () => {
  const sections = [
    adminSection({
      id: 'section-a',
      title: 'Intro',
      position: 0,
      lessons: [
        adminLesson({ id: 'lesson-1', sectionId: 'section-a', title: 'One', position: 0 }),
        adminLesson({ id: 'lesson-2', sectionId: 'section-a', title: 'Two', position: 1 }),
        adminLesson({ id: 'lesson-3', sectionId: 'section-a', title: 'Three', position: 2 }),
      ],
    }),
    adminSection({ id: 'section-b', title: 'Basics', position: 1 }),
    adminSection({ id: 'section-c', title: 'Advanced', position: 2 }),
  ];

  it('sends the full ordered id list when a section moves', async () => {
    let current = sections;
    const api = editorApi(adminCourse({ sections }), {
      [`GET ${COURSE_PATH}`]: () => ({ body: { data: adminCourse({ sections: current }) } }),
      [`PUT ${COURSE_PATH}/sections/order`]: (call) => {
        const ids = (call.body as { sectionIds: string[] }).sectionIds;
        current = ids.map((id) => sections.find((section) => section.id === id)!);
        return { body: { data: current } };
      },
    });
    renderRoute(`${COURSE_PATH}/curriculum`);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Move section “Basics” down' }),
    );

    await waitFor(() =>
      expect(api.callsTo('PUT', `${COURSE_PATH}/sections/order`)[0]?.body).toEqual({
        sectionIds: ['section-a', 'section-c', 'section-b'],
      }),
    );
    // The server's order is shown, and focus follows the moved section.
    await waitFor(() =>
      expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
        'Section 1: Intro',
        'Section 2: Advanced',
        'Section 3: Basics',
      ]),
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Move section “Basics” up' })).toHaveFocus(),
    );
    expect(screen.getByRole('button', { name: 'Move section “Basics” down' })).toBeDisabled();
  });

  it('sends every lesson of the section in its new order', async () => {
    const api = editorApi(adminCourse({ sections }), {
      'PUT /admin/sections/section-a/lessons/order': { body: { data: sections } },
    });
    renderRoute(`${COURSE_PATH}/curriculum`);

    await userEvent.click(await screen.findByRole('button', { name: 'Move lesson “One” down' }));

    await waitFor(() =>
      expect(api.callsTo('PUT', '/admin/sections/section-a/lessons/order')[0]?.body).toEqual({
        lessonIds: ['lesson-2', 'lesson-1', 'lesson-3'],
      }),
    );
    expect(screen.getByRole('button', { name: 'Move lesson “One” up' })).toBeDisabled();
  });

  it('adds sections and lessons, toggles preview and moves a lesson', async () => {
    const api = editorApi(adminCourse({ sections }), {
      [`POST ${COURSE_PATH}/sections`]: {
        status: 201,
        body: { data: adminSection({ id: 'section-d', title: 'Extras' }) },
      },
      'POST /admin/sections/section-b/lessons': {
        status: 201,
        body: { data: adminLesson({ id: 'lesson-9' }) },
      },
      'PATCH /admin/lessons/lesson-2': { body: { data: adminLesson({ isPreview: true }) } },
      'POST /admin/lessons/lesson-3/move': { body: { data: sections } },
    });
    renderRoute(`${COURSE_PATH}/curriculum`);

    await userEvent.type(await screen.findByLabelText('New section title'), 'Extras');
    await userEvent.click(screen.getByRole('button', { name: 'Add section' }));
    await waitFor(() =>
      expect(api.callsTo('POST', `${COURSE_PATH}/sections`)[0]?.body).toEqual({ title: 'Extras' }),
    );

    const basics = screen.getByRole('form', { name: 'Add a lesson to Basics' });
    await userEvent.type(within(basics).getByLabelText('New lesson title'), 'Reading notes');
    await userEvent.selectOptions(within(basics).getByLabelText('Type'), 'TEXT');
    await userEvent.click(within(basics).getByRole('button', { name: 'Add lesson' }));
    await waitFor(() =>
      expect(api.callsTo('POST', '/admin/sections/section-b/lessons')[0]?.body).toEqual({
        title: 'Reading notes',
        type: 'TEXT',
      }),
    );

    const preview = screen.getByRole('button', { name: 'Free preview for lesson “Two”' });
    expect(preview).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(preview);
    await waitFor(() =>
      expect(api.callsTo('PATCH', '/admin/lessons/lesson-2')[0]?.body).toEqual({
        isPreview: true,
      }),
    );

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Move lesson “Three” to another section' }),
      ).toBeEnabled(),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Move lesson “Three” to another section' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Move lesson' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Section'), 'section-c');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move lesson' }));
    await waitFor(() =>
      expect(api.callsTo('POST', '/admin/lessons/lesson-3/move')[0]?.body).toEqual({
        targetSectionId: 'section-c',
      }),
    );
  });

  it('confirms before deleting a lesson and reports a refused delete', async () => {
    const api = editorApi(adminCourse({ sections }), {
      'DELETE /admin/lessons/lesson-1': apiErrorResponse(
        409,
        'ILLEGAL_STATE',
        'Unpublish the course before removing its last published lesson',
      ),
    });
    renderRoute(`${COURSE_PATH}/curriculum`);

    await userEvent.click(await screen.findByRole('button', { name: 'Delete lesson “One”' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete this lesson?' });
    expect(dialog).toHaveTextContent(/hidden rather than erased/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete lesson' }));

    expect(
      await screen.findByText('Unpublish the course before removing its last published lesson'),
    ).toBeInTheDocument();
    expect(api.callsTo('DELETE', '/admin/lessons/lesson-1')).toHaveLength(1);
  });
});

describe('admin categories', () => {
  it('reorders with the full id list and explains a category in use', async () => {
    const categories = [
      adminCategory({ id: 'cat-1', name: 'Languages', position: 0, courseCount: 2 }),
      adminCategory({ id: 'cat-2', name: 'Business', slug: 'business', position: 1 }),
    ];
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/categories': { body: { data: categories } },
      'PUT /admin/categories/order': { body: { data: [...categories].reverse() } },
      'DELETE /admin/categories/cat-1': apiErrorResponse(409, 'CONFLICT', 'In use'),
    });
    renderRoute('/admin/categories');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Move category “Business” up' }),
    );
    await waitFor(() =>
      expect(api.callsTo('PUT', '/admin/categories/order')[0]?.body).toEqual({
        categoryIds: ['cat-2', 'cat-1'],
      }),
    );

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Delete category “Languages”' })).toBeEnabled(),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Delete category “Languages”' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete this category?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete category' }));
    expect(await within(dialog).findByText(/still used by one or more courses/)).toBeVisible();
  });
});

describe('admin course list paging', () => {
  it('offers a way back from a page past the end instead of "No courses yet"', async () => {
    mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/courses': { body: paginated([], { page: 3, total: 25, totalPages: 2 }) },
    });
    renderRoute('/admin/courses?page=3');

    expect(await screen.findByText('This page is empty')).toBeInTheDocument();
    expect(screen.queryByText('No courses yet')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the last page' })).toHaveAttribute(
      'href',
      '/admin/courses?page=2',
    );
  });
});

describe('course editor safeguards', () => {
  it('asks before leaving the details form with unsaved changes', async () => {
    editorApi();
    const { router } = renderRoute(COURSE_PATH);

    const title = await screen.findByLabelText(/^Title/);
    await userEvent.type(title, ' (updated)');
    await userEvent.click(screen.getByRole('link', { name: /Curriculum/ }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Leave without saving?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(router.state.location.pathname).toBe(COURSE_PATH);
    expect(screen.getByLabelText(/^Title/)).toHaveValue('Spoken English (updated)');

    await userEvent.click(screen.getByRole('link', { name: /Curriculum/ }));
    const again = await screen.findByRole('alertdialog', { name: 'Leave without saving?' });
    await userEvent.click(within(again).getByRole('button', { name: 'Leave without saving' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`${COURSE_PATH}/curriculum`));
  });

  it('leaves without asking when nothing has changed', async () => {
    editorApi();
    const { router } = renderRoute(COURSE_PATH);

    await screen.findByLabelText(/^Title/);
    await userEvent.click(screen.getByRole('link', { name: /Curriculum/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`${COURSE_PATH}/curriculum`));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('shows list errors under the row they are about when an earlier row is blank', async () => {
    const api = editorApi(adminCourse({ learningOutcomes: ['First', 'Second'], faqs: [] }), {
      [`PATCH ${COURSE_PATH}`]: apiErrorResponse(400, 'VALIDATION_ERROR', 'Invalid request', {
        details: [{ path: 'learningOutcomes.0', message: 'Too long' }],
      }),
    });
    renderRoute(COURSE_PATH);

    await userEvent.clear(await screen.findByLabelText('Outcome 1'));
    await userEvent.type(screen.getByLabelText('Outcome 2'), ' edited');
    // FAQ 1 left blank (dropped), FAQ 2 has a question but no answer.
    await userEvent.click(screen.getByRole('button', { name: 'Add question' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add question' }));
    await userEvent.type(screen.getByLabelText('Question 2'), 'Is it live?');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    // The client check catches the FAQ: the error is on Answer 2, not on the blank Answer 1.
    await waitFor(() => expect(screen.getByLabelText('Answer 2')).toHaveAttribute('aria-invalid'));
    expect(screen.getByLabelText('Answer 1')).not.toHaveAttribute('aria-invalid');
    expect(api.callsTo('PATCH', COURSE_PATH)).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Remove question 2' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.callsTo('PATCH', COURSE_PATH)).toHaveLength(1));
    expect(api.callsTo('PATCH', COURSE_PATH)[0]!.body).toEqual({
      learningOutcomes: ['Second edited'],
    });
    // The server's "learningOutcomes.0" is the second form row.
    await waitFor(() =>
      expect(screen.getByLabelText('Outcome 2')).toHaveAccessibleDescription('Too long'),
    );
    expect(screen.getByLabelText('Outcome 1')).not.toHaveAttribute('aria-invalid');
  });

  it('lets an archived course move back to draft', async () => {
    const api = editorApi(adminCourse({ status: 'ARCHIVED' }), {
      [`POST ${COURSE_PATH}/unpublish`]: { body: { data: adminCourse({ status: 'DRAFT' }) } },
    });
    renderRoute(COURSE_PATH);

    await userEvent.click(await screen.findByRole('button', { name: 'Move to draft' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Move this course back to draft?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move to draft' }));

    expect(await screen.findByText('Course moved to draft')).toBeInTheDocument();
    expect(api.callsTo('POST', `${COURSE_PATH}/unpublish`)).toHaveLength(1);
    expect(await screen.findByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('returns focus to the file chooser after cancelling or uploading a thumbnail', async () => {
    editorApi(adminCourse(), {
      [`POST ${COURSE_PATH}/thumbnail`]: {
        body: { data: adminCourse({ thumbnailUrl: '/api/v1/media/thumbnails/x-640.webp' }) },
      },
    });
    renderRoute(COURSE_PATH);
    const png = () =>
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'cover.png', { type: 'image/png' });

    await userEvent.upload(await screen.findByLabelText('Choose an image'), png());
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByLabelText('Choose an image')).toHaveFocus());

    await userEvent.upload(screen.getByLabelText('Choose an image'), png());
    await userEvent.click(screen.getByRole('button', { name: 'Upload thumbnail' }));
    await waitFor(() => expect(screen.getByLabelText('Choose a new image')).toHaveFocus());
  });
});

describe('curriculum builder state', () => {
  const sections = [
    adminSection({
      id: 'section-a',
      title: 'Intro',
      lessons: [
        adminLesson({ id: 'lesson-1', sectionId: 'section-a', title: 'One', position: 0 }),
        adminLesson({ id: 'lesson-2', sectionId: 'section-a', title: 'Two', position: 1 }),
      ],
    }),
    adminSection({ id: 'section-b', title: 'Basics', position: 1 }),
  ];

  it('opens the edit dialog without an error left over from another lesson', async () => {
    editorApi(adminCourse({ sections }), {
      'PATCH /admin/lessons/lesson-1': apiErrorResponse(
        409,
        'ILLEGAL_STATE',
        'This is the only published lesson of a published course.',
      ),
      'GET /admin/lessons/lesson-2/resources': { body: { data: [] } },
    });
    renderRoute(`${COURSE_PATH}/curriculum`);

    await userEvent.click(await screen.findByRole('button', { name: 'Unpublish lesson “One”' }));
    expect(
      await screen.findByText('This is the only published lesson of a published course.'),
    ).toBeInTheDocument();

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Edit lesson “Two”' })).toBeEnabled(),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Edit lesson “Two”' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit lesson' });
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/only published lesson/)).not.toBeInTheDocument();
  });

  it('stays busy until the refreshed curriculum arrives, so reorders include new items', async () => {
    let current = sections;
    let release: () => void = () => {};
    let gets = 0;
    const api = editorApi(adminCourse({ sections }), {
      [`GET ${COURSE_PATH}`]: async () => {
        gets += 1;
        // Hold back the refetch that follows the add.
        if (gets > 1) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        return { body: { data: adminCourse({ sections: current }) } };
      },
      [`POST ${COURSE_PATH}/sections`]: () => {
        current = [...sections, adminSection({ id: 'section-c', title: 'Extras', position: 2 })];
        return { status: 201, body: { data: current[2] } };
      },
      [`PUT ${COURSE_PATH}/sections/order`]: (call) => ({
        body: {
          data: (call.body as { sectionIds: string[] }).sectionIds.map((id) =>
            current.find((section) => section.id === id)!,
          ),
        },
      }),
    });
    renderRoute(`${COURSE_PATH}/curriculum`);

    await userEvent.type(await screen.findByLabelText('New section title'), 'Extras');
    await userEvent.click(screen.getByRole('button', { name: 'Add section' }));
    await waitFor(() => expect(api.callsTo('POST', `${COURSE_PATH}/sections`)).toHaveLength(1));
    await waitFor(() => expect(gets).toBe(2));

    // Saved, but the fresh list has not arrived: nothing can be reordered or added yet.
    // (Reorder buttons stay focusable while busy, so they use aria-disabled.)
    expect(screen.getByRole('button', { name: 'Move section “Intro” down' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Add section' })).toBeDisabled();

    release();
    const down = await screen.findByRole('button', { name: 'Move section “Basics” down' });
    await waitFor(() => expect(down).not.toHaveAttribute('aria-disabled'));
    await userEvent.click(down);
    await waitFor(() =>
      expect(api.callsTo('PUT', `${COURSE_PATH}/sections/order`)[0]?.body).toEqual({
        sectionIds: ['section-a', 'section-c', 'section-b'],
      }),
    );
  });
});

describe('admin categories state', () => {
  it('keeps reordering disabled until the list with the new category has arrived', async () => {
    const first = [adminCategory({ id: 'cat-1', name: 'Languages', position: 0 })];
    const added = adminCategory({ id: 'cat-2', name: 'Business', slug: 'business', position: 1 });
    let current = first;
    let release: () => void = () => {};
    let gets = 0;
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/categories': async () => {
        gets += 1;
        if (gets > 1) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        return { body: { data: current } };
      },
      'POST /admin/categories': () => {
        current = [...first, added];
        return { status: 201, body: { data: added } };
      },
      'PUT /admin/categories/order': { body: { data: [added, ...first] } },
    });
    renderRoute('/admin/categories');

    await userEvent.type(await screen.findByLabelText(/^Name/), 'Business');
    await userEvent.click(screen.getByRole('button', { name: 'Add category' }));
    await waitFor(() => expect(gets).toBe(2));
    expect(screen.getByRole('button', { name: 'Edit category “Languages”' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add category' })).toBeDisabled();

    release();
    const up = await screen.findByRole('button', { name: 'Move category “Business” up' });
    await waitFor(() => expect(up).not.toHaveAttribute('aria-disabled'));
    await userEvent.click(up);
    await waitFor(() =>
      expect(api.callsTo('PUT', '/admin/categories/order')[0]?.body).toEqual({
        categoryIds: ['cat-2', 'cat-1'],
      }),
    );
  });
});
