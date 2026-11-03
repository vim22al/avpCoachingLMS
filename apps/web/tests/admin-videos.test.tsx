import type { UploadOptions } from 'tus-js-client';
import { VIDEO_UPLOAD_CHUNK_BYTES, VIDEO_UPLOAD_MAX_BYTES } from '@avp/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isVideoInProgress } from '../src/features/admin-videos/hooks';
import { ADMIN, apiErrorResponse, mockApi, signedInAs, TEST_CSRF_TOKEN } from './helpers/api';
import { adminCourse, adminLesson, adminSection, paginated } from './helpers/courses';
import { renderRoute } from './helpers/render';
import {
  adminVideo,
  cloudflarePlayback,
  mockPlayback,
  uploadReservation,
  youtubePlayback,
} from './helpers/videos';

// tus-js-client sends real HTTP requests; the tests drive its callbacks by hand instead.
const tus = vi.hoisted(() => ({
  uploads: [] as Array<{
    file: File;
    options: UploadOptions;
    start: ReturnType<typeof vi.fn>;
    abort: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock('tus-js-client', () => ({
  Upload: class {
    file: File;
    options: UploadOptions;
    start = vi.fn();
    abort = vi.fn(() => Promise.resolve());
    constructor(file: File, options: UploadOptions) {
      this.file = file;
      this.options = options;
      tus.uploads.push(this);
    }
  },
}));

beforeEach(() => {
  tus.uploads.length = 0;
});

const LIBRARY = '/admin/videos';

function libraryApi(videos = [adminVideo()], extra: Parameters<typeof mockApi>[0] = {}) {
  return mockApi({
    ...signedInAs(ADMIN),
    'GET /admin/videos': { body: paginated(videos, { pageSize: 20 }) },
    ...extra,
  });
}

function videoFile(name = 'Lesson 1 intro.mp4', size = 2048): File {
  const file = new File(['x'], name, { type: 'video/mp4' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

describe('video library', () => {
  it('lists videos with their status and keeps the filters in the URL', async () => {
    const api = libraryApi([
      adminVideo({ id: 'v-1', title: 'Welcome', lessonCount: 2 }),
      adminVideo({
        id: 'v-2',
        title: 'Broken upload',
        status: 'ERROR',
        errorReason: 'The file is not a video',
        durationSeconds: null,
      }),
      adminVideo({
        id: 'v-3',
        title: 'Grammar recap',
        provider: 'YOUTUBE',
        youtubeVideoId: 'dQw4w9WgXcQ',
        durationSeconds: 750,
      }),
    ]);
    const { router } = renderRoute(`${LIBRARY}?provider=CLOUDFLARE_STREAM`);

    const table = await screen.findByRole('table', { name: 'Videos' });
    const rows = within(table).getAllByRole('row');
    expect(within(rows[1]!).getByText('Welcome')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Cloudflare')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Ready')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('1:35')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('2 lessons')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Failed')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('The file is not a video')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('YouTube')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('12:30')).toBeInTheDocument();
    // Preview only for ready videos; "Check status" only for unfinished Cloudflare ones.
    expect(
      within(table).getByRole('button', { name: 'Preview video “Welcome”' }),
    ).toBeInTheDocument();
    expect(
      within(table).queryByRole('button', { name: 'Preview video “Broken upload”' }),
    ).not.toBeInTheDocument();
    expect(
      within(table).getByRole('button', { name: 'Check status of video “Broken upload”' }),
    ).toBeInTheDocument();
    expect(
      within(table).queryByRole('button', { name: /Check status of video “Grammar recap”/ }),
    ).not.toBeInTheDocument();
    // The privacy limits are stated plainly.
    expect(screen.getByText(/No website can stop screen recording/)).toBeVisible();

    expect(api.callsTo('GET', '/admin/videos')[0]!.query.get('provider')).toBe('CLOUDFLARE_STREAM');
    expect(screen.getByLabelText('Source')).toHaveValue('CLOUDFLARE_STREAM');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'PROCESSING');
    await waitFor(() =>
      expect(router.state.location.search).toBe('?provider=CLOUDFLARE_STREAM&status=PROCESSING'),
    );
    await userEvent.type(screen.getByRole('searchbox'), 'intro{Enter}');
    await waitFor(() =>
      expect(Object.fromEntries(api.callsTo('GET', '/admin/videos').at(-1)!.query)).toEqual({
        provider: 'CLOUDFLARE_STREAM',
        status: 'PROCESSING',
        q: 'intro',
        pageSize: '20',
      }),
    );
  });

  it('checks the status of an unfinished upload', async () => {
    const api = libraryApi([adminVideo({ status: 'PROCESSING' })], {
      'POST /admin/videos/video-1/refresh': { body: { data: adminVideo() } },
    });
    renderRoute(LIBRARY);

    await userEvent.click(
      within(await screen.findByRole('table', { name: 'Videos' })).getByRole('button', {
        name: 'Check status of video “Welcome to the course”',
      }),
    );

    expect(await screen.findByText('Welcome to the course: Ready')).toBeInTheDocument();
    expect(
      api.callsTo('POST', '/admin/videos/video-1/refresh')[0]!.headers.get('X-CSRF-Token'),
    ).toBe(TEST_CSRF_TOKEN);
  });

  it('polls only while a video may still change by itself', () => {
    const now = Date.parse('2026-10-26T09:10:00.000Z');
    expect(isVideoInProgress(adminVideo({ status: 'PROCESSING' }), now)).toBe(true);
    expect(isVideoInProgress(adminVideo({ status: 'READY' }), now)).toBe(false);
    expect(isVideoInProgress(adminVideo({ status: 'ERROR' }), now)).toBe(false);
    expect(
      isVideoInProgress(
        adminVideo({ status: 'PENDING_UPLOAD', uploadExpiresAt: '2026-10-26T09:30:00.000Z' }),
        now,
      ),
    ).toBe(true);
    // An abandoned upload whose link has expired never changes.
    expect(
      isVideoInProgress(
        adminVideo({ status: 'PENDING_UPLOAD', uploadExpiresAt: '2026-10-26T09:00:00.000Z' }),
        now,
      ),
    ).toBe(false);
  });

  it('names the lessons that still use a video it cannot delete', async () => {
    const api = libraryApi([adminVideo({ lessonCount: 2 })], {
      'DELETE /admin/videos/video-1': apiErrorResponse(
        409,
        'ILLEGAL_STATE',
        'Lessons still use this video. Choose another video for them first.',
        {
          details: [
            { path: 'lessons', message: 'Greetings' },
            { path: 'lessons', message: 'Welcome' },
          ],
        },
      ),
    });
    renderRoute(LIBRARY);

    await userEvent.click(
      within(await screen.findByRole('table', { name: 'Videos' })).getByRole('button', {
        name: 'Delete video “Welcome to the course”',
      }),
    );
    const dialog = screen.getByRole('alertdialog', { name: 'Delete this video?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete video' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Lessons still use this video');
    expect(
      within(alert)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Greetings', 'Welcome']);
    expect(api.callsTo('DELETE', '/admin/videos/video-1')).toHaveLength(1);
  });

  it('renames a YouTube video and sets its length', async () => {
    const video = adminVideo({ provider: 'YOUTUBE', durationSeconds: null });
    const api = libraryApi([video], {
      'PATCH /admin/videos/video-1': (call) => ({
        body: { data: adminVideo({ ...video, ...(call.body as object) }) },
      }),
    });
    renderRoute(LIBRARY);

    await userEvent.click(
      within(await screen.findByRole('table', { name: 'Videos' })).getByRole('button', {
        name: 'Edit video “Welcome to the course”',
      }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Edit video' });
    const title = within(dialog).getByLabelText(/Title/);
    await userEvent.clear(title);
    await userEvent.type(title, 'Welcome!');
    await userEvent.type(within(dialog).getByLabelText('Length'), '12:30');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save video' }));

    expect(await screen.findByText('Video saved')).toBeInTheDocument();
    expect(api.callsTo('PATCH', '/admin/videos/video-1')[0]!.body).toEqual({
      title: 'Welcome!',
      durationSeconds: 750,
    });
  });
});

describe('adding a YouTube video', () => {
  it('warns that YouTube is public and blocks a bad link before sending', async () => {
    const api = libraryApi([]);
    renderRoute(LIBRARY);

    await userEvent.click(await screen.findByRole('button', { name: 'Add YouTube video' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a YouTube video' });
    expect(within(dialog).getByText(/YouTube videos are not private/)).toBeVisible();
    expect(within(dialog).getByText(/Upload paid lessons to Cloudflare/)).toBeVisible();

    await userEvent.type(within(dialog).getByLabelText(/Title/), 'Grammar recap');
    const link = within(dialog).getByLabelText(/YouTube link or video id/);
    await userEvent.type(link, 'https://vimeo.com/12345');
    expect(link).toHaveAccessibleDescription(/Paste a youtube\.com or youtu\.be video link/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add video' }));
    expect(api.callsTo('POST', '/admin/videos/youtube')).toHaveLength(0);

    await userEvent.clear(link);
    await userEvent.type(link, 'https://youtu.be/dQw4w9WgXcQ');
    expect(link).toHaveAccessibleDescription('Video id: dQw4w9WgXcQ');
    expect(link).not.toHaveAttribute('aria-invalid');
  });

  it('shows the server’s INVALID_YOUTUBE_ID on the link field, then adds the video', async () => {
    let attempts = 0;
    const api = libraryApi([], {
      'POST /admin/videos/youtube': () => {
        attempts += 1;
        return attempts === 1
          ? apiErrorResponse(400, 'INVALID_YOUTUBE_ID', 'This is not a YouTube video link.', {
              details: [{ path: 'urlOrId', message: 'The server could not read this video id' }],
            })
          : {
              status: 201,
              body: { data: adminVideo({ provider: 'YOUTUBE', title: 'Grammar recap' }) },
            };
      },
    });
    renderRoute(LIBRARY);

    await userEvent.click(await screen.findByRole('button', { name: 'Add YouTube video' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a YouTube video' });
    await userEvent.type(within(dialog).getByLabelText(/Title/), 'Grammar recap');
    const link = within(dialog).getByLabelText(/YouTube link or video id/);
    await userEvent.type(link, 'dQw4w9WgXcQ');
    await userEvent.type(within(dialog).getByLabelText('Length'), '8');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add video' }));

    await waitFor(() =>
      expect(link).toHaveAccessibleDescription(/The server could not read this video id/),
    );
    expect(link).toHaveAttribute('aria-invalid', 'true');
    expect(api.callsTo('POST', '/admin/videos/youtube')[0]!.body).toEqual({
      title: 'Grammar recap',
      urlOrId: 'dQw4w9WgXcQ',
      durationSeconds: 480,
    });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Add video' }));
    expect(await screen.findByText('YouTube video added')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Add a YouTube video' })).not.toBeInTheDocument();
  });
});

describe('uploading a video', () => {
  it('rejects a file over 30 GB without asking the server', async () => {
    const api = libraryApi([]);
    renderRoute(LIBRARY);

    await userEvent.click(await screen.findByRole('button', { name: 'Upload video' }));
    const dialog = screen.getByRole('dialog', { name: 'Upload a video' });
    const input = within(dialog).getByLabelText(/Video file/);
    await userEvent.upload(input, videoFile('huge.mp4', VIDEO_UPLOAD_MAX_BYTES + 1));

    expect(input).toHaveAccessibleDescription(/Videos can be at most 30 GB/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start upload' }));
    expect(api.callsTo('POST', '/admin/videos/uploads')).toHaveLength(0);
  });

  it('in development (mock protocol) sends no bytes and marks the video ready', async () => {
    const reservation = uploadReservation({ protocol: 'mock', uploadUrl: 'mock://upload' });
    const api = libraryApi([], {
      'POST /admin/videos/uploads': { status: 201, body: { data: reservation } },
      'POST /admin/videos/video-new/refresh': {
        body: { data: { ...reservation.video, status: 'READY' } },
      },
    });
    renderRoute(LIBRARY);

    await userEvent.click(await screen.findByRole('button', { name: 'Upload video' }));
    const dialog = screen.getByRole('dialog', { name: 'Upload a video' });
    await userEvent.upload(within(dialog).getByLabelText(/Video file/), videoFile());
    expect(within(dialog).getByLabelText(/Title/)).toHaveValue('Lesson 1 intro');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start upload' }));

    expect(
      await within(dialog).findByText(
        'Development mode: no file is uploaded; the video is marked ready',
        { exact: false },
      ),
    ).toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/videos/uploads')[0]!.body).toEqual({
      title: 'Lesson 1 intro',
      uploadLengthBytes: 2048,
    });
    expect(api.callsTo('POST', '/admin/videos/video-new/refresh')).toHaveLength(1);
    expect(tus.uploads).toHaveLength(0);
  });

  it('sends the file with tus to the reserved link and shows progress', async () => {
    const reservation = uploadReservation();
    const api = libraryApi([], {
      'POST /admin/videos/uploads': { status: 201, body: { data: reservation } },
      'POST /admin/videos/video-new/refresh': {
        body: { data: { ...reservation.video, status: 'PROCESSING' } },
      },
    });
    renderRoute(LIBRARY);

    await userEvent.click(await screen.findByRole('button', { name: 'Upload video' }));
    const dialog = screen.getByRole('dialog', { name: 'Upload a video' });
    const file = videoFile('Pronunciation.mov', 10_000);
    await userEvent.upload(within(dialog).getByLabelText(/Video file/), file);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start upload' }));

    await waitFor(() => expect(tus.uploads).toHaveLength(1));
    const upload = tus.uploads[0]!;
    expect(upload.file).toBe(file);
    expect(upload.options.uploadUrl).toBe(reservation.uploadUrl);
    expect(upload.options.endpoint).toBeUndefined();
    expect(upload.options.chunkSize).toBe(VIDEO_UPLOAD_CHUNK_BYTES);
    expect(upload.start).toHaveBeenCalledTimes(1);

    act(() => upload.options.onProgress?.(2_500, 10_000));
    const progress = within(dialog).getByRole('progressbar', { name: 'Upload progress' });
    expect(progress).toHaveAttribute('aria-valuenow', '25');
    expect(within(dialog).getByText(/The upload link works until/)).toBeInTheDocument();

    act(() => upload.options.onSuccess?.({ lastResponse: {} as never }));
    expect(await within(dialog).findByText('Upload complete')).toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/videos/video-new/refresh')).toHaveLength(1);
  });

  it('asks before stopping an upload, then removes the unfinished video', async () => {
    const reservation = uploadReservation();
    const api = libraryApi([], {
      'POST /admin/videos/uploads': { status: 201, body: { data: reservation } },
      'DELETE /admin/videos/video-new': { status: 204 },
    });
    renderRoute(LIBRARY);

    await userEvent.click(await screen.findByRole('button', { name: 'Upload video' }));
    const dialog = screen.getByRole('dialog', { name: 'Upload a video' });
    await userEvent.upload(within(dialog).getByLabelText(/Video file/), videoFile());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start upload' }));
    await waitFor(() => expect(tus.uploads).toHaveLength(1));

    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Upload a video' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop upload' }));

    expect(await screen.findByText('Upload cancelled')).toBeInTheDocument();
    expect(tus.uploads[0]!.abort).toHaveBeenCalled();
    expect(api.callsTo('DELETE', '/admin/videos/video-new')).toHaveLength(1);
  });
});

describe('video preview', () => {
  const videos = [
    adminVideo({ id: 'v-cf', title: 'Cloudflare clip' }),
    adminVideo({ id: 'v-yt', title: 'YouTube clip', provider: 'YOUTUBE' }),
    adminVideo({ id: 'v-mock', title: 'Dev clip' }),
  ];
  const previews = {
    'POST /admin/videos/v-cf/preview-playback': { body: { data: cloudflarePlayback } },
    'POST /admin/videos/v-yt/preview-playback': { body: { data: youtubePlayback } },
    'POST /admin/videos/v-mock/preview-playback': { body: { data: mockPlayback } },
  };

  it('plays Cloudflare and YouTube videos in an iframe and shows a placeholder in development', async () => {
    libraryApi(videos, previews);
    renderRoute(LIBRARY);

    const table = await screen.findByRole('table', { name: 'Videos' });
    await userEvent.click(
      within(table).getByRole('button', { name: 'Preview video “Cloudflare clip”' }),
    );
    let dialog = screen.getByRole('dialog', { name: 'Preview: Cloudflare clip' });
    const cloudflare = await within(dialog).findByTitle(/Video player/);
    expect(cloudflare).toHaveAttribute('src', cloudflarePlayback.iframeUrl);
    expect(cloudflare).toHaveAttribute('allow', expect.stringContaining('encrypted-media'));
    expect(cloudflare).toHaveAttribute('allowfullscreen');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));

    await userEvent.click(
      within(table).getByRole('button', { name: 'Preview video “YouTube clip”' }),
    );
    dialog = screen.getByRole('dialog', { name: 'Preview: YouTube clip' });
    expect(await within(dialog).findByTitle(/Video player/)).toHaveAttribute(
      'src',
      youtubePlayback.embedUrl,
    );
    await userEvent.keyboard('{Escape}');

    await userEvent.click(within(table).getByRole('button', { name: 'Preview video “Dev clip”' }));
    dialog = screen.getByRole('dialog', { name: 'Preview: Dev clip' });
    expect(await within(dialog).findByText('Development mode — no real video')).toBeVisible();
    expect(within(dialog).queryByTitle(/Video player/)).not.toBeInTheDocument();
  });
});

describe('lesson video picker', () => {
  const COURSE_PATH = '/admin/courses/course-1';
  // Lesson edits validate ids with the shared schema, so these must be UUIDs.
  const INTRO_ID = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b';
  const GRAMMAR_ID = '7a8b9c0d-1e2f-4a3b-9c4d-5e6f7a8b9c0d';

  function curriculumApi(lesson = adminLesson(), extra: Parameters<typeof mockApi>[0] = {}) {
    const course = adminCourse({ sections: [adminSection({ lessons: [lesson] })] });
    return mockApi({
      ...signedInAs(ADMIN),
      [`GET ${COURSE_PATH}`]: { body: { data: course } },
      'GET /admin/categories': { body: { data: [] } },
      'GET /admin/videos': (call) => ({
        body: paginated(
          [
            adminVideo({ id: INTRO_ID, title: 'Intro clip' }),
            adminVideo({ id: GRAMMAR_ID, title: 'Grammar recap', provider: 'YOUTUBE' }),
          ].filter((video) =>
            video.title.toLowerCase().includes((call.query.get('q') ?? '').toLowerCase()),
          ),
          { pageSize: 10 },
        ),
      }),
      'PATCH /admin/lessons/lesson-1': (call) => ({
        body: { data: adminLesson(call.body as object) },
      }),
      ...extra,
    });
  }

  it('searches the library and attaches the chosen video', async () => {
    const api = curriculumApi();
    renderRoute(`${COURSE_PATH}/curriculum`);

    await userEvent.click(await screen.findByRole('button', { name: 'Edit lesson “Welcome”' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit lesson' });
    expect(within(dialog).queryByText(/arrives in a later update/)).not.toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: /video library/ })).toHaveAttribute(
      'href',
      '/admin/videos',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose a video' }));
    await userEvent.type(within(dialog).getByLabelText('Search the video library'), 'grammar');
    await waitFor(() =>
      expect(api.callsTo('GET', '/admin/videos').at(-1)!.query.get('q')).toBe('grammar'),
    );
    expect(api.callsTo('GET', '/admin/videos').at(-1)!.query.get('pageSize')).toBe('10');
    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Choose video “Grammar recap”' }),
    );
    // A YouTube choice repeats the warning.
    expect(
      within(dialog).getByText(/Anyone with the link can watch a YouTube video/),
    ).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save lesson' }));

    expect(await screen.findByText('Lesson saved')).toBeInTheDocument();
    expect(api.callsTo('PATCH', '/admin/lessons/lesson-1')[0]!.body).toEqual({
      videoAssetId: GRAMMAR_ID,
    });
  });

  it('detaches a video, and previews a lesson whose video is ready', async () => {
    const lesson = adminLesson({
      video: {
        id: INTRO_ID,
        title: 'Intro clip',
        provider: 'CLOUDFLARE_STREAM',
        status: 'READY',
        durationSeconds: 95,
      },
      durationSeconds: 95,
    });
    const api = curriculumApi(lesson, {
      'POST /admin/lessons/lesson-1/preview-playback': { body: { data: cloudflarePlayback } },
    });
    renderRoute(`${COURSE_PATH}/curriculum`);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Watch the video of lesson “Welcome”' }),
    );
    const preview = screen.getByRole('dialog', { name: 'Preview: Welcome' });
    expect(await within(preview).findByTitle(/Video player/)).toHaveAttribute(
      'src',
      cloudflarePlayback.iframeUrl,
    );
    expect(api.callsTo('POST', '/admin/lessons/lesson-1/preview-playback')).toHaveLength(1);
    await userEvent.keyboard('{Escape}');

    await userEvent.click(screen.getByRole('button', { name: 'Edit lesson “Welcome”' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit lesson' });
    expect(within(dialog).getByText('Intro clip')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(within(dialog).getByText('No video chosen yet.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save lesson' }));

    await waitFor(() =>
      expect(api.callsTo('PATCH', '/admin/lessons/lesson-1')[0]?.body).toEqual({
        videoAssetId: null,
      }),
    );
  });
});

describe('admin navigation', () => {
  it('links to the video library', async () => {
    libraryApi([]);
    renderRoute(LIBRARY);

    expect(await screen.findByRole('heading', { name: 'Videos', level: 1 })).toBeInTheDocument();
    expect(document.title).toBe('Videos | AVP Learning');
    expect(screen.getAllByRole('link', { name: 'Videos' })[0]).toHaveAttribute(
      'href',
      '/admin/videos',
    );
  });
});
