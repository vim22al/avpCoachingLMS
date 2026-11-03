import type { AdminCouponListParams } from './api';

export const adminCouponKeys = {
  all: ['admin', 'coupons'] as const,
  list: (params: AdminCouponListParams) => ['admin', 'coupons', 'list', params] as const,
  /** Courses a coupon can be limited to. */
  courseOptions: ['admin', 'coupons', 'course-options'] as const,
};
