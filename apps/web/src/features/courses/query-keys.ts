import type { CourseListParams } from './api';

export const courseKeys = {
  all: ['courses'] as const,
  list: (params: CourseListParams) => ['courses', 'list', params] as const,
  detail: (slug: string) => ['courses', 'detail', slug] as const,
  categories: ['categories'] as const,
};
