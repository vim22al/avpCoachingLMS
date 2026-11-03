export const learnKeys = {
  all: ['learn'] as const,
  access: (courseId: string) => ['learn', 'access', courseId] as const,
  course: (courseId: string) => ['learn', 'course', courseId] as const,
  lesson: (lessonId: string) => ['learn', 'lesson', lessonId] as const,
  /** Playback for one lesson (a signed link for Cloudflare): fetched fresh, never kept. */
  playback: (lessonId: string) => ['learn', 'playback', lessonId] as const,
};
