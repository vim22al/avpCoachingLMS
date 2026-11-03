import type {
  PaginatedResponse,
  PublicCategory,
  PublicCourseCard,
  PublicCourseDetail,
  PublicCourseSort,
} from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';

// Public catalogue (docs/API.md §4). These responses never contain video ids, playback URLs or
// storage keys; the UI only ever reads the card/detail fields from the shared schemas.

export interface CourseListParams {
  q?: string;
  /** Category slug. */
  category?: string;
  sort?: PublicCourseSort;
  page?: number;
  pageSize?: number;
}

export function courseListSearch(params: CourseListParams): string {
  const search = new URLSearchParams();
  if (params.q) search.set('q', params.q);
  if (params.category) search.set('category', params.category);
  if (params.sort && params.sort !== 'newest') search.set('sort', params.sort);
  if (params.page && params.page > 1) search.set('page', String(params.page));
  if (params.pageSize) search.set('pageSize', String(params.pageSize));
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function fetchCourses(
  params: CourseListParams,
): Promise<PaginatedResponse<PublicCourseCard>> {
  return apiRequest<PaginatedResponse<PublicCourseCard>>(`/courses${courseListSearch(params)}`);
}

export function fetchCourse(slug: string): Promise<PublicCourseDetail> {
  return apiData<PublicCourseDetail>(`/courses/${encodeURIComponent(slug)}`);
}

export function fetchCategories(): Promise<PublicCategory[]> {
  return apiData<PublicCategory[]>('/categories');
}
