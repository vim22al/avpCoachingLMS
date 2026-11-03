import type {
  CreateSupportTicketRequest,
  DashboardResponse,
  MyCourse,
  MyOrderListResponse,
  MyTicketListResponse,
  SupportMessageRequest,
  SupportTicketDetail,
} from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';

// The student's own dashboard, courses, purchases and support tickets (docs/API.md §5/§6).
// Every route is scoped to the session user on the server.

const id = (value: string) => encodeURIComponent(value);

const pageQuery = (page: number) => (page > 1 ? `?page=${page}` : '');

export function fetchDashboard(): Promise<DashboardResponse> {
  return apiData<DashboardResponse>('/me/dashboard');
}

export function fetchMyCourses(): Promise<MyCourse[]> {
  return apiData<MyCourse[]>('/me/courses');
}

export function fetchMyOrders(page: number): Promise<MyOrderListResponse> {
  return apiRequest<MyOrderListResponse>(`/me/orders${pageQuery(page)}`);
}

export function fetchMyTickets(page: number): Promise<MyTicketListResponse> {
  return apiRequest<MyTicketListResponse>(`/me/support-tickets${pageQuery(page)}`);
}

export function fetchTicket(ticketId: string): Promise<SupportTicketDetail> {
  return apiData<SupportTicketDetail>(`/me/support-tickets/${id(ticketId)}`);
}

export function createTicket(input: CreateSupportTicketRequest): Promise<SupportTicketDetail> {
  return apiData<SupportTicketDetail>('/me/support-tickets', { method: 'POST', json: input });
}

export function replyToTicket(
  ticketId: string,
  input: SupportMessageRequest,
): Promise<SupportTicketDetail> {
  return apiData<SupportTicketDetail>(`/me/support-tickets/${id(ticketId)}/messages`, {
    method: 'POST',
    json: input,
  });
}
