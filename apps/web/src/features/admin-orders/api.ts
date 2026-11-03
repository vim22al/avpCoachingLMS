import type {
  AdminOrderDetail,
  AdminOrderListResponse,
  AdminPayment,
  AdminPaymentListResponse,
  CreateRefundRequest,
  CreateRefundResponse,
  OrderStatus,
  PaymentStatus,
} from '@avp/shared';
import { API_BASE_PATH } from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';

// Admin orders, payments and refunds (docs/API.md §8). Refunds are CSRF-protected by apiRequest,
// idempotent by key and audit-logged by the server.

const id = (value: string) => encodeURIComponent(value);

export interface AdminOrderFilters {
  q?: string;
  status?: OrderStatus;
  /** ISO instant: created at or after. */
  from?: string;
  /** ISO instant: created before. */
  to?: string;
}

export interface AdminOrderListParams extends AdminOrderFilters {
  page?: number;
  pageSize?: number;
}

function orderFilterSearch(params: AdminOrderFilters): URLSearchParams {
  const search = new URLSearchParams();
  if (params.q) search.set('q', params.q);
  if (params.status) search.set('status', params.status);
  if (params.from) search.set('from', params.from);
  if (params.to) search.set('to', params.to);
  return search;
}

export function fetchAdminOrders(params: AdminOrderListParams): Promise<AdminOrderListResponse> {
  const search = orderFilterSearch(params);
  if (params.page && params.page > 1) search.set('page', String(params.page));
  if (params.pageSize) search.set('pageSize', String(params.pageSize));
  const text = search.toString();
  return apiRequest<AdminOrderListResponse>(`/admin/orders${text ? `?${text}` : ''}`);
}

/** The CSV export of every order matching the filters (a plain download; the cookie signs it). */
export function ordersCsvUrl(filters: AdminOrderFilters): string {
  const text = orderFilterSearch(filters).toString();
  return `${API_BASE_PATH}/admin/exports/orders.csv${text ? `?${text}` : ''}`;
}

export function fetchAdminOrder(orderId: string): Promise<AdminOrderDetail> {
  return apiData<AdminOrderDetail>(`/admin/orders/${id(orderId)}`);
}

export interface AdminPaymentListParams {
  q?: string;
  status?: PaymentStatus;
  page?: number;
  pageSize?: number;
}

export function fetchAdminPayments(
  params: AdminPaymentListParams,
): Promise<AdminPaymentListResponse> {
  const search = new URLSearchParams();
  if (params.q) search.set('q', params.q);
  if (params.status) search.set('status', params.status);
  if (params.page && params.page > 1) search.set('page', String(params.page));
  if (params.pageSize) search.set('pageSize', String(params.pageSize));
  const text = search.toString();
  return apiRequest<AdminPaymentListResponse>(`/admin/payments${text ? `?${text}` : ''}`);
}

export function createRefund(
  paymentId: string,
  input: CreateRefundRequest,
): Promise<CreateRefundResponse> {
  return apiData<CreateRefundResponse>(`/admin/payments/${id(paymentId)}/refunds`, {
    method: 'POST',
    json: input,
  });
}

/** Re-reads the payment and its refunds from Razorpay. */
export function syncPayment(paymentId: string): Promise<AdminPayment> {
  return apiData<AdminPayment>(`/admin/payments/${id(paymentId)}/sync`, { method: 'POST' });
}
