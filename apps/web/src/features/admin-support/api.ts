import type {
  AdminTicketDetail,
  AdminTicketListResponse,
  AdminTicketReplyRequest,
  TicketStatus,
} from '@avp/shared';
import { CONTACT_TICKET_CATEGORY } from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';
import { queryString } from '../../lib/query-string';
import { ticketCategoryLabel } from '../student/labels';

// Support inbox (docs/API.md §8): student tickets and contact-form messages.

const id = (value: string) => encodeURIComponent(value);

export interface AdminTicketListParams {
  status?: TicketStatus;
  category?: string;
  userId?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}

export function fetchAdminTickets(params: AdminTicketListParams): Promise<AdminTicketListResponse> {
  return apiRequest<AdminTicketListResponse>(`/admin/support/tickets${queryString({ ...params })}`);
}

export function fetchAdminTicket(ticketId: string): Promise<AdminTicketDetail> {
  return apiData<AdminTicketDetail>(`/admin/support/tickets/${id(ticketId)}`);
}

/** Replies (optionally emailing it and changing the status). 409 when the ticket is closed. */
export function replyAsSupport(
  ticketId: string,
  input: AdminTicketReplyRequest,
): Promise<AdminTicketDetail> {
  return apiData<AdminTicketDetail>(`/admin/support/tickets/${id(ticketId)}/messages`, {
    method: 'POST',
    json: input,
  });
}

export function updateTicketStatus(
  ticketId: string,
  status: TicketStatus,
): Promise<AdminTicketDetail> {
  return apiData<AdminTicketDetail>(`/admin/support/tickets/${id(ticketId)}`, {
    method: 'PATCH',
    json: { status },
  });
}

export function adminTicketCategoryLabel(category: string): string {
  return category === CONTACT_TICKET_CATEGORY ? 'Contact form' : ticketCategoryLabel(category);
}

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  OPEN: 'Open',
  IN_PROGRESS: 'In progress',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
};

export const adminSupportKeys = {
  all: ['admin', 'support'] as const,
  list: (params: AdminTicketListParams) => ['admin', 'support', 'list', params] as const,
  ticket: (ticketId: string) => ['admin', 'support', 'ticket', ticketId] as const,
};
