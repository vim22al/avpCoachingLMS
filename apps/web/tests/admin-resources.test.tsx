import { RESOURCE_DEFAULT_MAX_BYTES, RESOURCE_FIELD_NAME } from '@avp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ADMIN, apiErrorResponse, mockApi, signedInAs, TEST_CSRF_TOKEN } from './helpers/api';
import { adminCourse, adminLesson, adminSection } from './helpers/courses';
import { lessonResource } from './helpers/learning';
import { renderRoute } from './helpers/render';

const COURSE = adminCourse({
  sections: [
    adminSection({
      lessons: [adminLesson({ id: 'lesson-2', title: 'Course notes', type: 'TEXT' })],
    }),
  ],
});

function resourcesApi(extra: Parameters<typeof mockApi>[0] = {}) {
  let resources = [lessonResource()];
  const api = mockApi({
    ...signedInAs(ADMIN),
    'GET /admin/courses/course-1': { body: { data: COURSE } },
    'GET /admin/categories': { body: { data: [] } },
    'GET /admin/lessons/lesson-2/resources': () => ({ body: { data: resources } }),
    'POST /admin/lessons/lesson-2/resources': (call) => {
      const form = call.body as FormData;
      const file = form.get(RESOURCE_FIELD_NAME) as File;
      const created = lessonResource({
        id: 'res-2',
        title: (form.get('title') as string | null) ?? file.name,
        filename: file.name,
        position: 1,
      });
      resources = [...resources, created];
      return { status: 201, body: { data: created } };
    },
    'DELETE /admin/resources/res-1': () => {
      resources = resources.filter((resource) => resource.id !== 'res-1');
      return { status: 204 };
    },
    ...extra,
  });
  return api;
}

function pdf(name = 'handout.pdf', size = 4096, type = 'application/pdf'): File {
  const file = new File(['%PDF'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

async function openLesson() {
  renderRoute('/admin/courses/course-1/curriculum');
  await userEvent.click(await screen.findByRole('button', { name: 'Edit lesson “Course notes”' }));
  const dialog = screen.getByRole('dialog', { name: 'Edit lesson' });
  await within(dialog).findByRole('list', { name: 'Lesson files' });
  return dialog;
}

describe('admin lesson resources', () => {
  it('lists the files and uploads a new one as multipart form data', async () => {
    const api = resourcesApi();
    const dialog = await openLesson();

    expect(within(dialog).getByText('Worksheet')).toBeInTheDocument();
    expect(within(dialog).getByText('worksheet.pdf · 2.0 KB')).toBeInTheDocument();
    const upload = within(dialog).getByRole('button', { name: 'Upload file' });
    expect(upload).toBeDisabled();

    await userEvent.upload(within(dialog).getByLabelText('File'), pdf());
    await userEvent.type(within(dialog).getByLabelText(/File title/), 'Unit 1 handout');
    await userEvent.click(upload);

    expect(await within(dialog).findByText('Unit 1 handout')).toBeInTheDocument();
    const post = api.callsTo('POST', '/admin/lessons/lesson-2/resources')[0]!;
    const form = post.body as FormData;
    expect((form.get(RESOURCE_FIELD_NAME) as File).name).toBe('handout.pdf');
    expect(form.get('title')).toBe('Unit 1 handout');
    expect(post.headers.get('X-CSRF-Token')).toBe(TEST_CSRF_TOKEN);
    // The browser sets the multipart boundary itself.
    expect(post.headers.get('Content-Type')).toBeNull();
  });

  it('rejects a wrong type or an oversized file before uploading', async () => {
    const api = resourcesApi();
    const dialog = await openLesson();
    const input = within(dialog).getByLabelText('File');

    await userEvent.upload(input, pdf('notes.docx', 100, 'application/msword'), {
      applyAccept: false,
    });
    expect(within(dialog).getByText('Choose a PDF, PNG, JPEG or WebP file.')).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Upload file' })).toBeDisabled();

    await userEvent.upload(input, pdf('huge.pdf', RESOURCE_DEFAULT_MAX_BYTES + 1));
    expect(within(dialog).getByText('The file must be 50 MB or smaller.')).toBeVisible();
    expect(api.callsTo('POST', '/admin/lessons/lesson-2/resources')).toHaveLength(0);
  });

  it('shows the server’s refusal of a file', async () => {
    resourcesApi({
      'POST /admin/lessons/lesson-2/resources': apiErrorResponse(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        'The file is not a PDF or an image.',
      ),
    });
    const dialog = await openLesson();

    await userEvent.upload(within(dialog).getByLabelText('File'), pdf());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Upload file' }));
    expect(await within(dialog).findByText('The file is not a PDF or an image.')).toBeVisible();
  });

  it('asks before removing a file, then removes it', async () => {
    const api = resourcesApi();
    const dialog = await openLesson();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove file “Worksheet”' }));
    const confirm = within(dialog).getByRole('group', { name: 'Confirm removing “Worksheet”' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Keep' }));
    expect(api.callsTo('DELETE', '/admin/resources/res-1')).toHaveLength(0);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove file “Worksheet”' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(api.callsTo('DELETE', '/admin/resources/res-1')).toHaveLength(1));
    expect(await within(dialog).findByText('No files yet.')).toBeInTheDocument();
  });
});
