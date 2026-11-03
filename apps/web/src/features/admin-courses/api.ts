import type {
  AdminCategory,
  AdminCourseDetail,
  AdminCourseListItem,
  AdminCourseSort,
  AdminLessonResource,
  AdminLesson,
  AdminSection,
  CourseStatus,
  CreateCategoryRequest,
  CreateCourseInput,
  CreateLessonRequest,
  MoveLessonRequest,
  PaginatedResponse,
  UpdateCategoryRequest,
  UpdateCourseInput,
  UpdateLessonRequest,
} from '@avp/shared';
import { RESOURCE_FIELD_NAME, THUMBNAIL_FIELD_NAME } from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';

// Admin course management (docs/API.md §8). Every mutation is CSRF-protected by apiRequest and
// audit-logged by the server. Bodies are checked with the shared schemas before sending.

const id = (value: string) => encodeURIComponent(value);

// ─────────────── Categories ───────────────

export function fetchAdminCategories(): Promise<AdminCategory[]> {
  return apiData<AdminCategory[]>('/admin/categories');
}

export function createCategory(input: CreateCategoryRequest): Promise<AdminCategory> {
  return apiData<AdminCategory>('/admin/categories', { method: 'POST', json: input });
}

export function updateCategory(
  categoryId: string,
  input: UpdateCategoryRequest,
): Promise<AdminCategory> {
  return apiData<AdminCategory>(`/admin/categories/${id(categoryId)}`, {
    method: 'PATCH',
    json: input,
  });
}

export function deleteCategory(categoryId: string): Promise<void> {
  return apiRequest(`/admin/categories/${id(categoryId)}`, { method: 'DELETE' });
}

export function reorderCategories(categoryIds: string[]): Promise<AdminCategory[]> {
  return apiData<AdminCategory[]>('/admin/categories/order', {
    method: 'PUT',
    json: { categoryIds },
  });
}

// ─────────────── Courses ───────────────

export interface AdminCourseListParams {
  q?: string;
  status?: CourseStatus;
  sort?: AdminCourseSort;
  page?: number;
  pageSize?: number;
}

export function fetchAdminCourses(
  params: AdminCourseListParams,
): Promise<PaginatedResponse<AdminCourseListItem>> {
  const search = new URLSearchParams();
  if (params.q) search.set('q', params.q);
  if (params.status) search.set('status', params.status);
  if (params.sort) search.set('sort', params.sort);
  if (params.page && params.page > 1) search.set('page', String(params.page));
  if (params.pageSize) search.set('pageSize', String(params.pageSize));
  const text = search.toString();
  return apiRequest<PaginatedResponse<AdminCourseListItem>>(
    `/admin/courses${text ? `?${text}` : ''}`,
  );
}

export function fetchAdminCourse(courseId: string): Promise<AdminCourseDetail> {
  return apiData<AdminCourseDetail>(`/admin/courses/${id(courseId)}`);
}

export function createCourse(input: CreateCourseInput): Promise<AdminCourseDetail> {
  return apiData<AdminCourseDetail>('/admin/courses', { method: 'POST', json: input });
}

export function updateCourse(
  courseId: string,
  input: UpdateCourseInput,
): Promise<AdminCourseDetail> {
  return apiData<AdminCourseDetail>(`/admin/courses/${id(courseId)}`, {
    method: 'PATCH',
    json: input,
  });
}

export type CourseStatusAction = 'publish' | 'unpublish' | 'archive';

export function changeCourseStatus(
  courseId: string,
  action: CourseStatusAction,
): Promise<AdminCourseDetail> {
  return apiData<AdminCourseDetail>(`/admin/courses/${id(courseId)}/${action}`, {
    method: 'POST',
  });
}

export function deleteCourse(courseId: string): Promise<void> {
  return apiRequest(`/admin/courses/${id(courseId)}`, { method: 'DELETE' });
}

export function uploadThumbnail(courseId: string, file: File): Promise<AdminCourseDetail> {
  const body = new FormData();
  body.append(THUMBNAIL_FIELD_NAME, file);
  return apiData<AdminCourseDetail>(`/admin/courses/${id(courseId)}/thumbnail`, {
    method: 'POST',
    body,
  });
}

export function removeThumbnail(courseId: string): Promise<AdminCourseDetail> {
  return apiData<AdminCourseDetail>(`/admin/courses/${id(courseId)}/thumbnail`, {
    method: 'DELETE',
  });
}

// ─────────────── Curriculum ───────────────

export function createSection(courseId: string, title: string): Promise<AdminSection> {
  return apiData<AdminSection>(`/admin/courses/${id(courseId)}/sections`, {
    method: 'POST',
    json: { title },
  });
}

export function reorderSections(courseId: string, sectionIds: string[]): Promise<AdminSection[]> {
  return apiData<AdminSection[]>(`/admin/courses/${id(courseId)}/sections/order`, {
    method: 'PUT',
    json: { sectionIds },
  });
}

export function updateSection(sectionId: string, title: string): Promise<AdminSection> {
  return apiData<AdminSection>(`/admin/sections/${id(sectionId)}`, {
    method: 'PATCH',
    json: { title },
  });
}

export function deleteSection(sectionId: string): Promise<void> {
  return apiRequest(`/admin/sections/${id(sectionId)}`, { method: 'DELETE' });
}

export function createLesson(sectionId: string, input: CreateLessonRequest): Promise<AdminLesson> {
  return apiData<AdminLesson>(`/admin/sections/${id(sectionId)}/lessons`, {
    method: 'POST',
    json: input,
  });
}

export function reorderLessons(sectionId: string, lessonIds: string[]): Promise<AdminSection[]> {
  return apiData<AdminSection[]>(`/admin/sections/${id(sectionId)}/lessons/order`, {
    method: 'PUT',
    json: { lessonIds },
  });
}

export function updateLesson(lessonId: string, input: UpdateLessonRequest): Promise<AdminLesson> {
  return apiData<AdminLesson>(`/admin/lessons/${id(lessonId)}`, { method: 'PATCH', json: input });
}

export function deleteLesson(lessonId: string): Promise<void> {
  return apiRequest(`/admin/lessons/${id(lessonId)}`, { method: 'DELETE' });
}

export function moveLesson(lessonId: string, input: MoveLessonRequest): Promise<AdminSection[]> {
  return apiData<AdminSection[]>(`/admin/lessons/${id(lessonId)}/move`, {
    method: 'POST',
    json: input,
  });
}

// ─────────────── Lesson resources (PRD §4.12) ───────────────

export function fetchLessonResources(lessonId: string): Promise<AdminLessonResource[]> {
  return apiData<AdminLessonResource[]>(`/admin/lessons/${id(lessonId)}/resources`);
}

/** Multipart upload; the title defaults to the file name on the server. */
export function uploadLessonResource(
  lessonId: string,
  file: File,
  title?: string,
): Promise<AdminLessonResource> {
  const body = new FormData();
  if (title) body.append('title', title);
  body.append(RESOURCE_FIELD_NAME, file);
  return apiData<AdminLessonResource>(`/admin/lessons/${id(lessonId)}/resources`, {
    method: 'POST',
    body,
  });
}

export function deleteLessonResource(resourceId: string): Promise<void> {
  return apiRequest(`/admin/resources/${id(resourceId)}`, { method: 'DELETE' });
}
