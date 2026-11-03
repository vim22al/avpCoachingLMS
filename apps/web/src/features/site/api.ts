import type {
  ContactRequest,
  LeadRequest,
  PublicPage,
  PublicSite,
  PublicTestimonial,
} from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';

// Public website content and forms (docs/API.md §4). The GETs are identical for every visitor;
// the forms answer 204 (also for honeypot hits, so bots learn nothing).

export function fetchSite(): Promise<PublicSite> {
  return apiData<PublicSite>('/site');
}

/** A published CMS page; unpublished or unknown slugs are 404 NOT_FOUND. */
export function fetchPage(slug: string): Promise<PublicPage> {
  return apiData<PublicPage>(`/pages/${encodeURIComponent(slug)}`);
}

/** Published testimonials in the admin's order; with a course id, only that course's. */
export function fetchTestimonials(courseId?: string): Promise<PublicTestimonial[]> {
  const query = courseId ? `?courseId=${encodeURIComponent(courseId)}` : '';
  return apiData<PublicTestimonial[]>(`/testimonials${query}`);
}

export function submitContact(input: ContactRequest): Promise<void> {
  return apiRequest('/contact', { method: 'POST', json: input });
}

export function submitLead(input: LeadRequest): Promise<void> {
  return apiRequest('/leads', { method: 'POST', json: input });
}
