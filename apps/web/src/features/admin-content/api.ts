import type {
  AdminLeadListResponse,
  AdminPage,
  AdminPageListItem,
  AdminSite,
  AdminTestimonial,
  AdminTestimonialListResponse,
  CreatePageRequest,
  CreateTestimonialRequest,
  SiteMedia,
  UpdateSiteRequest,
  UpdateTestimonialRequest,
  UpsertPageRequest,
} from '@avp/shared';
import { MAX_PAGE_SIZE, THUMBNAIL_FIELD_NAME } from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';
import { queryString } from '../../lib/query-string';

// Website content admin (docs/API.md §8 "Content"). Every mutation is CSRF-protected by
// apiRequest and audit-logged by the server; page HTML is sanitized there too.

const id = (value: string) => encodeURIComponent(value);

// ─────────────── Site sections & featured courses ───────────────

export function fetchAdminSite(): Promise<AdminSite> {
  return apiData<AdminSite>('/admin/site');
}

/** Replaces the sections given (each one whole). */
export function updateSite(input: UpdateSiteRequest): Promise<AdminSite> {
  return apiData<AdminSite>('/admin/site', { method: 'PUT', json: input });
}

export function updateFeaturedCourses(courseIds: string[]): Promise<AdminSite> {
  return apiData<AdminSite>('/admin/site/featured-courses', {
    method: 'PUT',
    json: { courseIds },
  });
}

/** Uploads a site image (hero, social preview, testimonial photo); store the returned key. */
export function uploadSiteImage(file: File): Promise<SiteMedia> {
  const body = new FormData();
  body.append(THUMBNAIL_FIELD_NAME, file);
  return apiData<SiteMedia>('/admin/media', { method: 'POST', body });
}

// ─────────────── Pages ───────────────

export function fetchAdminPages(): Promise<AdminPageListItem[]> {
  return apiData<AdminPageListItem[]>('/admin/pages');
}

export function fetchAdminPage(slug: string): Promise<AdminPage> {
  return apiData<AdminPage>(`/admin/pages/${id(slug)}`);
}

/** Creates a new page only: 409 CONFLICT when the address is taken. */
export function createPage(input: CreatePageRequest): Promise<AdminPage> {
  return apiData<AdminPage>('/admin/pages', { method: 'POST', json: input });
}

/** Creates the page or replaces it. */
export function savePage(slug: string, input: UpsertPageRequest): Promise<AdminPage> {
  return apiData<AdminPage>(`/admin/pages/${id(slug)}`, { method: 'PUT', json: input });
}

export function deletePage(slug: string): Promise<void> {
  return apiRequest(`/admin/pages/${id(slug)}`, { method: 'DELETE' });
}

// ─────────────── Testimonials ───────────────

/** Every testimonial in display order (the list is small: at most 200). */
export async function fetchAllTestimonials(): Promise<AdminTestimonial[]> {
  const first = await apiRequest<AdminTestimonialListResponse>(
    `/admin/testimonials${queryString({ pageSize: MAX_PAGE_SIZE })}`,
  );
  const rest = await Promise.all(
    Array.from({ length: first.meta.totalPages - 1 }, (_, index) =>
      apiRequest<AdminTestimonialListResponse>(
        `/admin/testimonials${queryString({ pageSize: MAX_PAGE_SIZE, page: index + 2 })}`,
      ),
    ),
  );
  return [...first.data, ...rest.flatMap((page) => page.data)].sort(
    (a, b) => a.position - b.position,
  );
}

export function createTestimonial(input: CreateTestimonialRequest): Promise<AdminTestimonial> {
  return apiData<AdminTestimonial>('/admin/testimonials', { method: 'POST', json: input });
}

export function updateTestimonial(
  testimonialId: string,
  input: UpdateTestimonialRequest,
): Promise<AdminTestimonial> {
  return apiData<AdminTestimonial>(`/admin/testimonials/${id(testimonialId)}`, {
    method: 'PATCH',
    json: input,
  });
}

export function deleteTestimonial(testimonialId: string): Promise<void> {
  return apiRequest(`/admin/testimonials/${id(testimonialId)}`, { method: 'DELETE' });
}

export function reorderTestimonials(testimonialIds: string[]): Promise<AdminTestimonial[]> {
  return apiData<AdminTestimonial[]>('/admin/testimonials/order', {
    method: 'PUT',
    json: { testimonialIds },
  });
}

// ─────────────── Leads ───────────────

export interface AdminLeadListParams {
  q?: string;
  page?: number;
  pageSize?: number;
}

export function fetchAdminLeads(params: AdminLeadListParams): Promise<AdminLeadListResponse> {
  return apiRequest<AdminLeadListResponse>(`/admin/leads${queryString({ ...params })}`);
}

export function deleteLead(leadId: string): Promise<void> {
  return apiRequest(`/admin/leads/${id(leadId)}`, { method: 'DELETE' });
}

export const adminContentKeys = {
  all: ['admin', 'content'] as const,
  site: ['admin', 'content', 'site'] as const,
  pages: ['admin', 'content', 'pages'] as const,
  page: (slug: string) => ['admin', 'content', 'pages', slug] as const,
  testimonials: ['admin', 'content', 'testimonials'] as const,
  leads: (params: AdminLeadListParams) => ['admin', 'content', 'leads', params] as const,
  courseOptions: ['admin', 'content', 'course-options'] as const,
};
