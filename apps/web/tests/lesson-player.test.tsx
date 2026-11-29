import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOUDFLARE_SDK_SRC } from '../src/features/learning/player/cloudflare';
import {
  YOUTUBE_API_SRC,
  type YouTubePlayerOptions,
} from '../src/features/learning/player/youtube';
import { apiErrorResponse, mockApi, signedInAs, STUDENT, TEST_CSRF_TOKEN } from './helpers/api';
import { learnCourse, learnLesson, textLesson } from './helpers/learning';
import { renderRoute } from './helpers/render';
import { cloudflarePlayback, mockPlayback, youtubePlayback } from './helpers/videos';

// Third-party player scripts are never fetched in tests: the loader is mocked and the tests
// install fake `YT` / `Stream` globals that they drive by hand.
const scripts = vi.hoisted(() => ({
  loaded: [] as string[],
  /** Runs when a script "loads", e.g. to define the global it provides. */
  onLoad: null as ((src: string) => void) | null,
}));
vi.mock('../src/features/learning/player/load-script', () => ({
  loadScript: (src: string) => {
    scripts.loaded.push(src);
    scripts.onLoad?.(src);
    return Promise.resolve();
  },
}));

const LESSON_PATH = '/learn/course-1/lessons/lesson-1';

function playerApi(playback: unknown, extra: Parameters<typeof mockApi>[0] = {}) {
  return mockApi({
    ...signedInAs(STUDENT),
    'GET /learn/lessons/lesson-1': { body: { data: learnLesson() } },
    'GET /learn/courses/course-1': { body: { data: learnCourse() } },
    'POST /learn/lessons/lesson-1/playback': { body: { data: playback } },
    'PUT /learn/lessons/lesson-1/progress': (call) => ({
      body: {
        data: {
          recorded: true,
          completed: (call.body as { positionSeconds: number }).positionSeconds >= 14,
          positionSeconds: (call.body as { positionSeconds: number }).positionSeconds,
          watchedSeconds: 15,
          courseProgressPercent: 50,
        },
      },
    }),
    ...extra,
  });
}

const progressBodies = (api: ReturnType<typeof mockApi>) =>
  api.callsTo('PUT', '/learn/lessons/lesson-1/progress').map((call) => call.body);

const playbackCalls = (api: ReturnType<typeof mockApi>) =>
  api.callsTo('POST', '/learn/lessons/lesson-1/playback');

/** Steps fake time through a failed playback request's retries: 1 s, 2 s, then 4 s apart. */
async function runPlaybackRetries(api: ReturnType<typeof mockApi>) {
  const before = playbackCalls(api).length;
  for (const [index, delay] of [1_000, 2_000, 4_000].entries()) {
    await act(() => vi.advanceTimersByTimeAsync(delay));
    await waitFor(() => expect(playbackCalls(api)).toHaveLength(before + index + 1));
  }
}

beforeEach(() => {
  scripts.loaded.length = 0;
  scripts.onLoad = null;
});

afterEach(() => {
  vi.useRealTimers();
  delete window.YT;
  delete window.Stream;
});

describe('lesson player (mock provider)', () => {
  it('reports progress on play, every 15 s and on pause, and updates the sidebar', async () => {
    const api = playerApi(mockPlayback);
    renderRoute(LESSON_PATH);

    expect(await screen.findByRole('heading', { level: 1, name: 'Welcome' })).toBeInTheDocument();
    const nav = await screen.findByRole('navigation', { name: 'Course content' });
    expect(within(nav).getByText(/0% complete/)).toBeInTheDocument();
    expect(screen.getByText('hello')).toContainHTML('strong');
    expect(screen.getByRole('link', { name: 'Download Worksheet' })).toHaveAttribute(
      'href',
      '/api/v1/learn/resources/res-1/download',
    );
    expect(screen.getByRole('link', { name: /Next lesson/ })).toHaveAttribute(
      'href',
      '/learn/course-1/lessons/lesson-2',
    );
    const play = await screen.findByRole('button', { name: 'Play' });

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(play);
    await waitFor(() => expect(progressBodies(api)).toHaveLength(1));
    expect(progressBodies(api)[0]).toEqual({ positionSeconds: 0, playing: true });
    expect(
      api.callsTo('PUT', '/learn/lessons/lesson-1/progress')[0]!.headers.get('X-CSRF-Token'),
    ).toBe(TEST_CSRF_TOKEN);

    await act(() => vi.advanceTimersByTimeAsync(15_000));
    await waitFor(() => expect(progressBodies(api)).toHaveLength(2));
    // The fake player's 15th tick and the heartbeat fall due together; either may run first.
    const heartbeat = progressBodies(api)[1] as { positionSeconds: number; playing: boolean };
    expect(heartbeat.playing).toBe(true);
    expect([14, 15]).toContain(heartbeat.positionSeconds);

    // The answer marks the lesson complete: the sidebar ticks it and shows the new percentage.
    await waitFor(() => expect(within(nav).getByText(/50% complete/)).toBeInTheDocument());
    expect(within(nav).getByRole('link', { name: /Welcome \(completed\)/ })).toBeInTheDocument();
    expect(within(nav).getByRole('progressbar', { name: 'Course progress' })).toHaveAttribute(
      'aria-valuenow',
      '50',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(progressBodies(api)).toHaveLength(3));
    expect(progressBodies(api)[2]).toMatchObject({ playing: false });
  });

  it('reports at once, then every 15 s, when reporting starts during playback', async () => {
    // The enrollment (from the course) only arrives after the student pressed play.
    let loadCourse: () => void = () => undefined;
    const api = playerApi(mockPlayback, {
      'GET /learn/courses/course-1': () =>
        new Promise((resolve) => {
          loadCourse = () => resolve({ body: { data: learnCourse() } });
        }),
    });
    renderRoute(LESSON_PATH);

    const play = await screen.findByRole('button', { name: 'Play' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(play);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(progressBodies(api)).toHaveLength(0);

    loadCourse();
    await screen.findByRole('navigation', { name: 'Course content' });
    await waitFor(() => expect(progressBodies(api)).toHaveLength(1));
    const first = progressBodies(api)[0] as { positionSeconds: number; playing: boolean };
    expect(first.playing).toBe(true);
    expect(first.positionSeconds).toBeGreaterThanOrEqual(5);

    await act(() => vi.advanceTimersByTimeAsync(15_000));
    await waitFor(() => expect(progressBodies(api)).toHaveLength(2));
    expect(progressBodies(api)[1]).toMatchObject({ playing: true });
  });

  it('sends a beacon with the CSRF token when the page is hidden mid-play', async () => {
    const api = playerApi(mockPlayback);
    const sendBeacon = vi.fn((_url: string, _data?: BodyInit | null) => true);
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator) as Navigator, { sendBeacon }),
    );
    renderRoute(LESSON_PATH);

    const play = await screen.findByRole('button', { name: 'Play' });
    await screen.findByRole('navigation', { name: 'Course content' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(play);
    await waitFor(() => expect(progressBodies(api)).toHaveLength(1));
    await act(() => vi.advanceTimersByTimeAsync(7_000));

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const [url, data] = sendBeacon.mock.calls[0]!;
    expect(url).toBe('/api/v1/learn/lessons/lesson-1/progress/beacon');
    const blob = data as Blob;
    expect(blob.type).toBe('text/plain');
    expect(JSON.parse(await blob.text())).toEqual({
      positionSeconds: 7,
      playing: false,
      csrfToken: TEST_CSRF_TOKEN,
    });
  });

  it('does not report progress for a visitor watching a free preview', async () => {
    const api = mockApi({
      'GET /learn/lessons/lesson-1': { body: { data: learnLesson() } },
      'POST /learn/lessons/lesson-1/playback': { body: { data: mockPlayback } },
    });
    renderRoute(`${LESSON_PATH}?course=spoken-english`);

    expect(await screen.findByText('Free preview')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the course' })).toHaveAttribute(
      'href',
      '/courses/spoken-english',
    );
    expect(screen.queryByRole('navigation', { name: 'Course content' })).not.toBeInTheDocument();
    const play = await screen.findByRole('button', { name: 'Play' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(play);
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(progressBodies(api)).toHaveLength(0);
    expect(api.callsTo('GET', '/learn/courses/course-1')).toHaveLength(0);
  });
});

describe('lesson player (YouTube)', () => {
  it('loads the IFrame API once, resumes on youtube-nocookie and reports state changes', async () => {
    const created: YouTubePlayerOptions[] = [];
    let time = 42;
    let ready = false;
    window.YT = {
      Player: class {
        constructor(_element: HTMLElement, options: YouTubePlayerOptions) {
          created.push(options);
          setTimeout(() => {
            options.events.onReady();
            ready = true;
          }, 0);
        }
        getCurrentTime = () => time;
        seekTo = vi.fn();
        getIframe = () => document.createElement('iframe');
        destroy = vi.fn();
      },
    };
    const api = playerApi({ ...youtubePlayback, resumePositionSeconds: 42 });
    renderRoute(LESSON_PATH);

    await waitFor(() => expect(created).toHaveLength(1));
    const options = created[0]!;
    expect(options.host).toBe('https://www.youtube-nocookie.com');
    expect(options.videoId).toBe('dQw4w9WgXcQ');
    expect(options.playerVars.start).toBe(42);
    // YT already existed, so the script was not needed.
    expect(scripts.loaded).not.toContain(YOUTUBE_API_SRC);
    await screen.findByRole('navigation', { name: 'Course content' });
    await waitFor(() => expect(ready).toBe(true));
    // Let the page take the adapter and start listening.
    await act(() => Promise.resolve());

    act(() => options.events.onStateChange({ data: 1 }));
    await waitFor(() =>
      expect(progressBodies(api)).toEqual([{ positionSeconds: 42, playing: true }]),
    );
    time = 50.7;
    act(() => options.events.onStateChange({ data: 2 }));
    await waitFor(() => expect(progressBodies(api)).toHaveLength(2));
    expect(progressBodies(api)[1]).toEqual({ positionSeconds: 50, playing: false });
  });
});

describe('lesson player (Cloudflare Stream)', () => {
  function installStream() {
    const handlers: Record<string, () => void> = {};
    const player = {
      currentTime: 0,
      addEventListener: (event: string, handler: () => void) => {
        handlers[event] = handler;
      },
      removeEventListener: vi.fn(),
    };
    const Stream = vi.fn((_iframe: HTMLIFrameElement) => player);
    window.Stream = Stream;
    return { handlers, player, Stream };
  }

  it('starts the iframe at the resume point and tracks it through the Stream SDK', async () => {
    const stream = installStream();
    const api = playerApi({ ...cloudflarePlayback, resumePositionSeconds: 42 });
    renderRoute(LESSON_PATH);

    const iframe = await screen.findByTitle('Video player: Welcome to the course');
    expect(iframe).toHaveAttribute(
      'src',
      'https://customer-abc.cloudflarestream.com/signed-token/iframe?startTime=42',
    );
    await waitFor(() => expect(stream.Stream).toHaveBeenCalledWith(iframe));
    await screen.findByRole('navigation', { name: 'Course content' });

    stream.player.currentTime = 43;
    act(() => stream.handlers.play!());
    await waitFor(() =>
      expect(progressBodies(api)).toEqual([{ positionSeconds: 43, playing: true }]),
    );
    stream.player.currentTime = 60;
    act(() => stream.handlers.pause!());
    await waitFor(() => expect(progressBodies(api)).toHaveLength(2));
    expect(progressBodies(api)[1]).toEqual({ positionSeconds: 60, playing: false });
  });

  it('loads the SDK lazily and renews the token before it expires', async () => {
    const now = Date.now();
    let issued = 0;
    const api = playerApi(null, {
      'POST /learn/lessons/lesson-1/playback': () => {
        issued += 1;
        return {
          body: {
            data: {
              ...cloudflarePlayback,
              iframeUrl: `https://customer-abc.cloudflarestream.com/token-${issued}/iframe`,
              expiresAt: new Date(now + 90_000).toISOString(),
            },
          },
        };
      },
    });
    // The SDK "loads" (via the mocked loader) and defines Stream.
    const stream = installStream();
    delete window.Stream;
    scripts.onLoad = () => {
      window.Stream = stream.Stream;
    };
    vi.useFakeTimers({ shouldAdvanceTime: true, now });
    renderRoute(LESSON_PATH);

    const first = await screen.findByTitle('Video player: Welcome to the course');
    expect(first.getAttribute('src')).toContain('token-1');
    await waitFor(() => expect(scripts.loaded).toEqual([CLOUDFLARE_SDK_SRC]));
    await waitFor(() => expect(stream.Stream).toHaveBeenCalledTimes(1));
    await screen.findByRole('navigation', { name: 'Course content' });
    await act(() => Promise.resolve());

    stream.player.currentTime = 80;
    act(() => stream.handlers.play!());
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    await waitFor(() => expect(issued).toBe(2));
    const second = await screen.findByTitle('Video player: Welcome to the course');
    await waitFor(() => expect(second.getAttribute('src')).toContain('token-2'));
    // Reloaded where the student was, still playing.
    expect(second.getAttribute('src')).toContain('startTime=80');
    expect(second.getAttribute('src')).toContain('autoplay=true');
    expect(api.callsTo('POST', '/learn/lessons/lesson-1/playback')).toHaveLength(2);
  });

  it('keeps the heartbeat going when the renewed player is already playing as it takes over', async () => {
    const now = Date.now();
    let issued = 0;
    const api = playerApi(null, {
      'POST /learn/lessons/lesson-1/playback': () => {
        issued += 1;
        return {
          body: {
            data: {
              ...cloudflarePlayback,
              iframeUrl: `https://customer-abc.cloudflarestream.com/token-${issued}/iframe`,
              expiresAt: new Date(now + 90_000).toISOString(),
            },
          },
        };
      },
    });
    const stream = installStream();
    vi.useFakeTimers({ shouldAdvanceTime: true, now });
    renderRoute(LESSON_PATH);

    await waitFor(() => expect(stream.Stream).toHaveBeenCalledTimes(1));
    await screen.findByRole('navigation', { name: 'Course content' });
    await act(() => Promise.resolve());
    stream.player.currentTime = 80;
    act(() => stream.handlers.play!());
    await waitFor(() => expect(progressBodies(api)).toHaveLength(1));

    // The renewed iframe autoplays: it is playing before its adapter reaches the page, so no
    // play event is left for the progress reporter.
    stream.player.addEventListener = (event, handler) => {
      stream.handlers[event] = handler;
      if (event === 'play') handler();
    };
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    await waitFor(() => expect(stream.Stream).toHaveBeenCalledTimes(2));
    // Reports after the old player's last one (playing: false) come from the new player.
    const fromNewPlayer = () => {
      const bodies = progressBodies(api) as { positionSeconds: number; playing: boolean }[];
      const handover = bodies.findIndex((body) => !body.playing);
      return handover === -1 ? [] : bodies.slice(handover + 1);
    };
    await waitFor(() => expect(fromNewPlayer()).toEqual([{ positionSeconds: 80, playing: true }]));

    await act(() => vi.advanceTimersByTimeAsync(15_000));
    await waitFor(() => expect(fromNewPlayer()).toHaveLength(2));
    expect(fromNewPlayer()[1]).toEqual({ positionSeconds: 80, playing: true });
  });

  it('keeps playing on the current token when a renewal fails, and renews again later', async () => {
    const now = Date.now();
    let issued = 0;
    let offline = false;
    const api = playerApi(null, {
      'POST /learn/lessons/lesson-1/playback': () => {
        if (offline) return Promise.reject(new TypeError('Failed to fetch'));
        issued += 1;
        return {
          body: {
            data: {
              ...cloudflarePlayback,
              iframeUrl: `https://customer-abc.cloudflarestream.com/token-${issued}/iframe`,
              expiresAt: new Date(now + 90_000).toISOString(),
            },
          },
        };
      },
    });
    const stream = installStream();
    vi.useFakeTimers({ shouldAdvanceTime: true, now });
    renderRoute(LESSON_PATH);

    const player = await screen.findByTitle('Video player: Welcome to the course');
    expect(player.getAttribute('src')).toContain('token-1');
    await waitFor(() => expect(stream.Stream).toHaveBeenCalledTimes(1));
    await screen.findByRole('navigation', { name: 'Course content' });

    // The connection drops as the token is renewed (30 s in): the renewal and its retries fail…
    offline = true;
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(playbackCalls(api)).toHaveLength(2));
    await runPlaybackRetries(api);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    // …but the student keeps watching on the current token, which works for another minute.
    expect(screen.getByTitle('Video player: Welcome to the course')).toBe(player);
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();
    expect(playbackCalls(api)).toHaveLength(5);

    // Back online: the renewal is tried again 30 s after it failed, and the player moves over.
    offline = false;
    await act(() => vi.advanceTimersByTimeAsync(26_000));
    await waitFor(() =>
      expect(
        screen.getByTitle('Video player: Welcome to the course').getAttribute('src'),
      ).toContain('token-2'),
    );
    expect(playbackCalls(api)).toHaveLength(6);
  });

  it('stops on a refused renewal and says why, without asking again', async () => {
    const now = Date.now();
    let refuse = false;
    const api = playerApi(null, {
      'POST /learn/lessons/lesson-1/playback': () =>
        refuse
          ? apiErrorResponse(403, 'ENROLLMENT_EXPIRED', 'Your access has ended.')
          : {
              body: {
                data: { ...cloudflarePlayback, expiresAt: new Date(now + 90_000).toISOString() },
              },
            },
    });
    installStream();
    vi.useFakeTimers({ shouldAdvanceTime: true, now });
    renderRoute(LESSON_PATH);

    await screen.findByTitle('Video player: Welcome to the course');
    await screen.findByRole('navigation', { name: 'Course content' });
    refuse = true;
    await act(() => vi.advanceTimersByTimeAsync(30_000));

    expect(await screen.findByText('Your access to this course has ended')).toBeInTheDocument();
    expect(screen.queryByTitle('Video player: Welcome to the course')).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(playbackCalls(api)).toHaveLength(2);
  });
});

describe('lesson player errors', () => {
  it('sends visitors to log in for a lesson that needs an account (401)', async () => {
    mockApi({
      'GET /learn/lessons/lesson-1': apiErrorResponse(401, 'UNAUTHENTICATED', 'Please log in.'),
    });
    const { router } = renderRoute(LESSON_PATH);

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent(LESSON_PATH)}`);
  });

  it('explains an expired enrollment (403) with a link to the course page', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      'GET /learn/lessons/lesson-1': apiErrorResponse(403, 'ENROLLMENT_EXPIRED', 'Ended'),
      'GET /learn/courses/course-1': apiErrorResponse(403, 'ENROLLMENT_EXPIRED', 'Ended'),
    });
    renderRoute(`${LESSON_PATH}?course=spoken-english`);

    expect(await screen.findByText('Your access to this course has ended')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the course page' })).toHaveAttribute(
      'href',
      '/courses/spoken-english',
    );
  });

  it('says a video that is still processing (409) will be ready soon', async () => {
    const api = playerApi(null, {
      'POST /learn/lessons/lesson-1/playback': apiErrorResponse(
        409,
        'VIDEO_NOT_READY',
        'Not ready',
      ),
    });
    renderRoute(LESSON_PATH);

    expect(await screen.findByText('This video is still being prepared')).toBeInTheDocument();
    // The rest of the lesson still shows.
    expect(screen.getByRole('heading', { level: 1, name: 'Welcome' })).toBeInTheDocument();
    // A refusal is not asked again.
    expect(playbackCalls(api)).toHaveLength(1);
  });

  it('retries a failing playback request (429), then offers to try again', async () => {
    let fail = true;
    const api = playerApi(null, {
      'POST /learn/lessons/lesson-1/playback': () =>
        fail
          ? apiErrorResponse(429, 'RATE_LIMITED', 'Too many requests.')
          : { body: { data: mockPlayback } },
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderRoute(LESSON_PATH);

    await screen.findByRole('heading', { level: 1, name: 'Welcome' });
    await waitFor(() => expect(playbackCalls(api)).toHaveLength(1));
    await runPlaybackRetries(api);

    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
    expect(
      screen.getByText('Too many attempts. Please wait a moment and try again.'),
    ).toBeInTheDocument();
    expect(playbackCalls(api)).toHaveLength(4);

    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Play' })).toBeInTheDocument();
    expect(playbackCalls(api)).toHaveLength(5);
  });

  it('shows a not-found state for an unknown lesson (404)', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      'GET /learn/lessons/lesson-1': apiErrorResponse(404, 'NOT_FOUND', 'Lesson not found.'),
      'GET /learn/courses/course-1': { body: { data: learnCourse() } },
    });
    renderRoute(LESSON_PATH);

    expect(await screen.findByText("We couldn't find that lesson")).toBeInTheDocument();
  });
});

describe('text lessons and course entry', () => {
  it('marks a text lesson complete and updates the sidebar', async () => {
    const api = mockApi({
      ...signedInAs(STUDENT),
      'GET /learn/lessons/lesson-2': { body: { data: textLesson() } },
      'GET /learn/courses/course-1': { body: { data: learnCourse() } },
      'POST /learn/lessons/lesson-2/complete': {
        body: { data: { completed: true, courseProgressPercent: 50 } },
      },
    });
    renderRoute('/learn/course-1/lessons/lesson-2');

    const nav = await screen.findByRole('navigation', { name: 'Course content' });
    await userEvent.click(await screen.findByRole('button', { name: 'Mark complete' }));

    expect(await screen.findByText('Completed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark complete' })).not.toBeInTheDocument();
    expect(api.callsTo('POST', '/learn/lessons/lesson-2/complete')).toHaveLength(1);
    expect(within(nav).getByText(/50% complete/)).toBeInTheDocument();
    expect(within(nav).getByText(/1 of 2 lessons/)).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: /Course notes \(completed\)/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    // Text lessons have no player.
    expect(api.callsTo('POST', '/learn/lessons/lesson-2/playback')).toHaveLength(0);
  });

  it('opens /learn/:courseId at the lesson to resume', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      'GET /learn/courses/course-1': { body: { data: learnCourse() } },
      'GET /learn/lessons/lesson-2': { body: { data: textLesson() } },
    });
    const { router } = renderRoute('/learn/course-1');

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/learn/course-1/lessons/lesson-2'),
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Course notes' })).toBeVisible();
  });
});
