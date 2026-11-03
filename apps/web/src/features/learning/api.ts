import type {
  CompleteLessonResponse,
  CourseAccessResponse,
  EnrollFreeResponse,
  LearnCourse,
  LearnLesson,
  LessonProgressBeacon,
  LessonProgressRequest,
  LessonProgressResponse,
  PlaybackResponse,
} from '@avp/shared';
import { API_BASE_PATH, PROGRESS_BEACON_CSRF_FIELD } from '@avp/shared';
import { apiData } from '../../lib/api-client';

// Student learning (docs/API.md §5). Everything is scoped to the session user on the server;
// preview lessons (and their playback and files) are also open to visitors without a session.

const id = (value: string) => encodeURIComponent(value);

/** GET /me/courses/:courseId/access — only called for signed-in users. */
export function fetchCourseAccess(courseId: string): Promise<CourseAccessResponse> {
  return apiData<CourseAccessResponse>(`/me/courses/${id(courseId)}/access`);
}

/** POST /learn/courses/:courseId/enroll-free (verified email required). */
export function enrollFree(courseId: string): Promise<EnrollFreeResponse> {
  return apiData<EnrollFreeResponse>(`/learn/courses/${id(courseId)}/enroll-free`, {
    method: 'POST',
  });
}

/** GET /learn/courses/:courseId — curriculum with the student's progress (enrolled only). */
export function fetchLearnCourse(courseId: string): Promise<LearnCourse> {
  return apiData<LearnCourse>(`/learn/courses/${id(courseId)}`);
}

/** GET /learn/lessons/:lessonId — preview lessons need no session. */
export function fetchLearnLesson(lessonId: string): Promise<LearnLesson> {
  return apiData<LearnLesson>(`/learn/lessons/${id(lessonId)}`);
}

/** POST /learn/lessons/:lessonId/playback — short-lived for Cloudflare; never cached. */
export function requestPlayback(lessonId: string): Promise<PlaybackResponse> {
  return apiData<PlaybackResponse>(`/learn/lessons/${id(lessonId)}/playback`, { method: 'POST' });
}

/** PUT /learn/lessons/:lessonId/progress — the player's heartbeat. */
export function reportProgress(
  lessonId: string,
  input: LessonProgressRequest,
  { keepalive = false }: { keepalive?: boolean } = {},
): Promise<LessonProgressResponse> {
  return apiData<LessonProgressResponse>(`/learn/lessons/${id(lessonId)}/progress`, {
    method: 'PUT',
    json: input,
    // Lets the last report of a page that is going away still reach the server.
    ...(keepalive ? { keepalive } : {}),
  });
}

/** POST /learn/lessons/:lessonId/complete — "Mark complete" for text lessons. */
export function completeLesson(lessonId: string): Promise<CompleteLessonResponse> {
  return apiData<CompleteLessonResponse>(`/learn/lessons/${id(lessonId)}/complete`, {
    method: 'POST',
  });
}

/**
 * The last report when the page is going away (`pagehide`, tab hidden). `sendBeacon` survives
 * the page unloading but cannot set headers, so the CSRF token travels in the `text/plain`
 * JSON body (the API accepts that on this one path only). Returns false when the browser
 * refused to queue it.
 */
export function sendProgressBeacon(
  lessonId: string,
  input: LessonProgressRequest,
  csrfToken: string,
): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') {
    return false;
  }
  const body: LessonProgressBeacon = { ...input, [PROGRESS_BEACON_CSRF_FIELD]: csrfToken };
  const blob = new Blob([JSON.stringify(body)], { type: 'text/plain' });
  return navigator.sendBeacon(
    `${API_BASE_PATH}/learn/lessons/${id(lessonId)}/progress/beacon`,
    blob,
  );
}

/** A resource download (the server streams the file or redirects to a signed URL). */
export function resourceDownloadUrl(resourceId: string): string {
  return `${API_BASE_PATH}/learn/resources/${id(resourceId)}/download`;
}
