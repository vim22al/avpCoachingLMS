import type {
  AdminAnnouncement,
  AdminAnnouncementListResponse,
  CreateAnnouncementRequest,
} from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';
import { queryString } from '../../lib/query-string';

// Admin announcements (docs/API.md §8, PRD §4.15): emailed through the outbox, so delivery
// counts move from queued to sent/failed over the following minutes.

export function fetchAnnouncements(page: number): Promise<AdminAnnouncementListResponse> {
  return apiRequest<AdminAnnouncementListResponse>(`/admin/announcements${queryString({ page })}`);
}

export function createAnnouncement(input: CreateAnnouncementRequest): Promise<AdminAnnouncement> {
  return apiData<AdminAnnouncement>('/admin/announcements', { method: 'POST', json: input });
}

export const announcementKeys = {
  all: ['admin', 'announcements'] as const,
  list: (page: number) => ['admin', 'announcements', 'list', page] as const,
  courseOptions: ['admin', 'announcements', 'course-options'] as const,
};
