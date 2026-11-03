import type { AdminOrderListParams, AdminPaymentListParams } from './api';

export const adminOrderKeys = {
  /** Orders and payments (a refund or sync changes both). */
  all: ['admin', 'orders'] as const,
  orderList: (params: AdminOrderListParams) => ['admin', 'orders', 'list', params] as const,
  order: (orderId: string) => ['admin', 'orders', 'detail', orderId] as const,
  paymentList: (params: AdminPaymentListParams) => ['admin', 'orders', 'payments', params] as const,
};
