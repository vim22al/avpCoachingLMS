import type { AdminCourseListParams } from './api';

export const adminCourseKeys = {
  all: ['admin', 'courses'] as const,
  lists: ['admin', 'courses', 'list'] as const,
  list: (params: AdminCourseListParams) => ['admin', 'courses', 'list', params] as const,
  detail: (courseId: string) => ['admin', 'courses', 'detail', courseId] as const,
  categories: ['admin', 'categories'] as const,
  /** Mutation key shared by every curriculum change of one course. */
  curriculumMutation: (courseId: string) => ['admin', 'curriculum', courseId] as const,
  /** Files attached to one lesson. */
  lessonResources: (lessonId: string) => ['admin', 'lesson-resources', lessonId] as const,
};
