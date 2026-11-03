import type { LearnCourse } from '@avp/shared';
import type { QueryClient } from '@tanstack/react-query';
import { studentKeys } from '../student/query-keys';
import { learnKeys } from './query-keys';

/**
 * Applies a progress answer to the cached curriculum, so the sidebar's ticks and course
 * percentage update without refetching. The server's percentage is used as is.
 */
export function applyLessonProgress(
  queryClient: QueryClient,
  courseId: string,
  lessonId: string,
  { completed, courseProgressPercent }: { completed: boolean; courseProgressPercent: number },
): void {
  // Set inside the updater (it runs synchronously).
  const outcome = { newlyCompleted: false };
  queryClient.setQueryData<LearnCourse>(learnKeys.course(courseId), (course) => {
    if (!course) return course;
    const sections = course.sections.map((section) => ({
      ...section,
      lessons: section.lessons.map((lesson) => {
        if (lesson.id !== lessonId || !completed || lesson.progress?.completed) return lesson;
        outcome.newlyCompleted = true;
        return {
          ...lesson,
          progress: {
            positionSeconds: lesson.progress?.positionSeconds ?? 0,
            watchedPercent: lesson.progress?.watchedPercent ?? null,
            completed: true,
          },
        };
      }),
    }));
    const completedLessons = sections.reduce(
      (count, section) =>
        count + section.lessons.filter((lesson) => lesson.progress?.completed).length,
      0,
    );
    return { ...course, sections, completedLessons, progressPercent: courseProgressPercent };
  });
  // The dashboard and "My courses" show the same numbers.
  if (outcome.newlyCompleted) void queryClient.invalidateQueries({ queryKey: studentKeys.all });
}
