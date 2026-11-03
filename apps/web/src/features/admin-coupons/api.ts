import type {
  AdminCoupon,
  AdminCouponListResponse,
  CreateCouponRequest,
  UpdateCouponRequest,
} from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';

// Admin coupons (docs/API.md §8 "coupons"). Mutations are CSRF-protected and audit-logged.

const id = (value: string) => encodeURIComponent(value);

export interface AdminCouponListParams {
  q?: string;
  active?: 'true' | 'false';
  page?: number;
  pageSize?: number;
}

export function fetchAdminCoupons(params: AdminCouponListParams): Promise<AdminCouponListResponse> {
  const search = new URLSearchParams();
  if (params.q) search.set('q', params.q);
  if (params.active) search.set('active', params.active);
  if (params.page && params.page > 1) search.set('page', String(params.page));
  if (params.pageSize) search.set('pageSize', String(params.pageSize));
  const text = search.toString();
  return apiRequest<AdminCouponListResponse>(`/admin/coupons${text ? `?${text}` : ''}`);
}

export function createCoupon(input: CreateCouponRequest): Promise<AdminCoupon> {
  return apiData<AdminCoupon>('/admin/coupons', { method: 'POST', json: input });
}

export function updateCoupon(couponId: string, input: UpdateCouponRequest): Promise<AdminCoupon> {
  return apiData<AdminCoupon>(`/admin/coupons/${id(couponId)}`, { method: 'PATCH', json: input });
}

/** Refused with 409 HAS_FINANCIAL_HISTORY once the coupon has been used. */
export function deleteCoupon(couponId: string): Promise<void> {
  return apiRequest(`/admin/coupons/${id(couponId)}`, { method: 'DELETE' });
}
