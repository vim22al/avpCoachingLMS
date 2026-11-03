import { courseSlugSchema } from '@avp/shared';

/** The lesson player. `courseSlug` lets the page link back to the course before it loads. */
export function lessonPath(courseId: string, lessonId: string, courseSlug?: string): string {
  const base = `/learn/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lessonId)}`;
  return courseSlug ? `${base}?course=${encodeURIComponent(courseSlug)}` : base;
}

/** Opens the course where the student left off (or at its first lesson). */
export function learnCoursePath(courseId: string): string {
  return `/learn/${encodeURIComponent(courseId)}`;
}

/** The public course page for a slug, or the catalogue when the slug is unknown or invalid. */
export function coursePagePath(slug: string | null | undefined): string {
  if (!slug || !courseSlugSchema.safeParse(slug).success) return '/courses';
  return `/courses/${encodeURIComponent(slug)}`;
}
