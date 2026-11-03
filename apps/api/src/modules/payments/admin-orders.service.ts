import { once } from 'node:events';
import type { Writable } from 'node:stream';
import {
  buildPaginationMeta,
  type AdminOrderDetail,
  type AdminOrderExportQuery,
  type AdminOrderListItem,
  type AdminOrderListQuery,
  type AdminOrderListResponse,
  type AdminPayment,
  type AdminPaymentListQuery,
  type AdminPaymentListResponse,
  type AdminRefund,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { csvRow, paiseToRupees } from '../../utils/csv.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { notFound, toIso } from '../courses/course-helpers.js';
import { refundablePaise } from './payment-rules.js';

// Admin read APIs for orders and payments (docs/API.md §8), used by the Phase 9 admin UI, and
// the streamed CSV export. Mutations (refunds, sync) live in payments.service.ts.

const userRef = { select: { id: true, name: true, email: true } } as const;

export const orderListSelect = {
  id: true,
  orderNumber: true,
  status: true,
  subtotalPaise: true,
  discountPaise: true,
  totalPaise: true,
  currency: true,
  gatewayOrderId: true,
  createdAt: true,
  paidAt: true,
  user: userRef,
  coupon: { select: { code: true } },
  items: { orderBy: { id: 'asc' }, select: { courseTitleSnapshot: true } },
} as const satisfies Prisma.OrderSelect;

type OrderListRow = Prisma.OrderGetPayload<{ select: typeof orderListSelect }>;

export function toListItem(row: OrderListRow): AdminOrderListItem {
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    status: row.status,
    user: row.user,
    courseTitles: row.items.map((item) => item.courseTitleSnapshot),
    subtotalPaise: row.subtotalPaise,
    discountPaise: row.discountPaise,
    totalPaise: row.totalPaise,
    currency: row.currency,
    couponCode: row.coupon?.code ?? null,
    gatewayOrderId: row.gatewayOrderId,
    createdAt: row.createdAt.toISOString(),
    paidAt: toIso(row.paidAt),
  };
}

const refundSelect = {
  id: true,
  paymentId: true,
  gatewayRefundId: true,
  amountPaise: true,
  status: true,
  reason: true,
  revokeEnrollment: true,
  processedAt: true,
  createdAt: true,
  requestedBy: { select: { id: true, name: true } },
} as const satisfies Prisma.RefundSelect;

type RefundRow = Prisma.RefundGetPayload<{ select: typeof refundSelect }>;

function toAdminRefund(row: RefundRow): AdminRefund {
  return {
    id: row.id,
    paymentId: row.paymentId,
    gatewayRefundId: row.gatewayRefundId,
    amountPaise: row.amountPaise,
    status: row.status,
    reason: row.reason,
    revokeEnrollment: row.revokeEnrollment,
    requestedBy: row.requestedBy,
    processedAt: toIso(row.processedAt),
    createdAt: row.createdAt.toISOString(),
  };
}

export const paymentSelect = {
  id: true,
  orderId: true,
  gateway: true,
  gatewayPaymentId: true,
  status: true,
  amountPaise: true,
  amountRefundedPaise: true,
  currency: true,
  method: true,
  errorCode: true,
  errorDescription: true,
  signatureVerifiedAt: true,
  webhookConfirmedAt: true,
  capturedAt: true,
  createdAt: true,
  order: { select: { orderNumber: true, user: userRef } },
  refunds: { orderBy: { createdAt: 'asc' }, select: refundSelect },
} as const satisfies Prisma.PaymentSelect;

type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof paymentSelect }>;

export function toAdminPayment(row: PaymentRow): AdminPayment {
  const pending = row.refunds
    .filter((refund) => refund.status === 'PENDING')
    .reduce((sum, refund) => sum + refund.amountPaise, 0);
  return {
    id: row.id,
    orderId: row.orderId,
    orderNumber: row.order.orderNumber,
    user: row.order.user,
    gateway: row.gateway,
    gatewayPaymentId: row.gatewayPaymentId,
    status: row.status,
    amountPaise: row.amountPaise,
    amountRefundedPaise: row.amountRefundedPaise,
    refundablePaise: refundablePaise({ ...row, pendingRefundPaise: pending }),
    currency: row.currency,
    method: row.method,
    errorCode: row.errorCode,
    errorDescription: row.errorDescription,
    signatureVerifiedAt: toIso(row.signatureVerifiedAt),
    webhookConfirmedAt: toIso(row.webhookConfirmedAt),
    capturedAt: toIso(row.capturedAt),
    createdAt: row.createdAt.toISOString(),
  };
}

function orderWhere(query: AdminOrderExportQuery): Prisma.OrderWhereInput {
  const q = query.q;
  return {
    AND: [
      query.status ? { status: query.status } : {},
      query.from ? { createdAt: { gte: new Date(query.from) } } : {},
      query.to ? { createdAt: { lt: new Date(query.to) } } : {},
      q
        ? {
            OR: [
              { orderNumber: { contains: q } },
              { user: { email: { contains: q } } },
              { gatewayOrderId: q },
              { payments: { some: { gatewayPaymentId: q } } },
            ],
          }
        : {},
    ],
  };
}

const CSV_HEADER = [
  'Order number',
  'Status',
  'Created at (UTC)',
  'Paid at (UTC)',
  'Student name',
  'Student email',
  'Courses',
  'Coupon',
  'Subtotal (INR)',
  'Discount (INR)',
  'Total (INR)',
  'Currency',
  'Gateway order id',
  'Gateway payment ids',
];
const CSV_BATCH = 500;
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

export function createAdminOrdersService({ prisma }: { prisma: PrismaClient }) {
  return {
    /** GET /admin/orders — newest first. */
    async listOrders(query: AdminOrderListQuery): Promise<AdminOrderListResponse> {
      const where = orderWhere(query);
      const [total, rows] = await Promise.all([
        prisma.order.count({ where }),
        prisma.order.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: orderListSelect,
        }),
      ]);
      return { data: rows.map(toListItem), meta: buildPaginationMeta(query, total) };
    },

    /** GET /admin/orders/:orderId — items, payments with refunds, coupon use, enrollments. */
    async getOrder(orderId: string): Promise<AdminOrderDetail> {
      const row = await prisma.order.findUnique({
        where: { id: orderId },
        select: {
          ...orderListSelect,
          items: {
            orderBy: { id: 'asc' },
            select: {
              courseId: true,
              courseTitleSnapshot: true,
              unitPricePaise: true,
              discountPaise: true,
              finalPricePaise: true,
            },
          },
          payments: { orderBy: { createdAt: 'asc' }, select: paymentSelect },
          redemption: {
            select: {
              couponId: true,
              status: true,
              discountPaise: true,
              coupon: { select: { code: true } },
            },
          },
          enrollments: {
            orderBy: { enrolledAt: 'asc' },
            select: { id: true, courseId: true, status: true, enrolledAt: true, revokedAt: true },
          },
        },
      });
      if (!row) throw notFound('Order');
      return {
        ...toListItem(row),
        items: row.items.map((item) => ({
          courseId: item.courseId,
          courseTitle: item.courseTitleSnapshot,
          unitPricePaise: item.unitPricePaise,
          discountPaise: item.discountPaise,
          finalPricePaise: item.finalPricePaise,
        })),
        payments: row.payments.map((payment) => ({
          ...toAdminPayment(payment),
          refunds: payment.refunds.map(toAdminRefund),
        })),
        redemption: row.redemption
          ? {
              couponId: row.redemption.couponId,
              code: row.redemption.coupon.code,
              status: row.redemption.status,
              discountPaise: row.redemption.discountPaise,
            }
          : null,
        enrollments: row.enrollments.map((enrollment) => ({
          id: enrollment.id,
          courseId: enrollment.courseId,
          status: enrollment.status,
          enrolledAt: enrollment.enrolledAt.toISOString(),
          revokedAt: toIso(enrollment.revokedAt),
        })),
      };
    },

    /** GET /admin/payments — newest first; `q` matches the gateway payment id or order number. */
    async listPayments(query: AdminPaymentListQuery): Promise<AdminPaymentListResponse> {
      const where: Prisma.PaymentWhereInput = {
        AND: [
          query.status ? { status: query.status } : {},
          query.q
            ? {
                OR: [
                  { gatewayPaymentId: query.q },
                  { order: { orderNumber: { contains: query.q } } },
                  { order: { user: { email: { contains: query.q } } } },
                ],
              }
            : {},
        ],
      };
      const [total, rows] = await Promise.all([
        prisma.payment.count({ where }),
        prisma.payment.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: paymentSelect,
        }),
      ]);
      return { data: rows.map(toAdminPayment), meta: buildPaginationMeta(query, total) };
    },

    async getPayment(paymentId: string): Promise<AdminPayment> {
      const row = await prisma.payment.findUnique({
        where: { id: paymentId },
        select: paymentSelect,
      });
      if (!row) throw notFound('Payment');
      return toAdminPayment(row);
    },

    async getRefund(refundId: string): Promise<AdminRefund> {
      const row = await prisma.refund.findUnique({ where: { id: refundId }, select: refundSelect });
      if (!row) throw notFound('Refund');
      return toAdminRefund(row);
    },

    /**
     * GET /admin/exports/orders.csv — streamed in batches (keyset on id) so memory stays flat.
     * Every text cell is formula-injection-safe (utils/csv.ts). The export is audit-logged.
     */
    async exportOrdersCsv(
      auth: AuthContext,
      query: AdminOrderExportQuery,
      out: Writable,
      meta: RequestMeta,
    ): Promise<number> {
      await recordAudit(prisma, {
        actorUserId: auth.user.id,
        action: 'orders.export',
        entityType: 'Order',
        metadata: { ...query },
        meta,
      });
      const write = async (chunk: string) => {
        if (!out.write(chunk)) await once(out, 'drain');
      };
      // UTF-8 byte order mark so Excel reads ₹ and non-English names correctly.
      await write(`${BYTE_ORDER_MARK}${csvRow(CSV_HEADER)}`);
      const where = orderWhere(query);
      let cursor: string | undefined;
      let count = 0;
      for (;;) {
        const rows = await prisma.order.findMany({
          where,
          orderBy: { id: 'asc' },
          take: CSV_BATCH,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          select: {
            ...orderListSelect,
            payments: { orderBy: { createdAt: 'asc' }, select: { gatewayPaymentId: true } },
          },
        });
        if (rows.length === 0) break;
        let chunk = '';
        for (const row of rows) {
          chunk += csvRow([
            row.orderNumber,
            row.status,
            row.createdAt.toISOString(),
            toIso(row.paidAt),
            row.user.name,
            row.user.email,
            row.items.map((item) => item.courseTitleSnapshot).join('; '),
            row.coupon?.code ?? null,
            paiseToRupees(row.subtotalPaise),
            paiseToRupees(row.discountPaise),
            paiseToRupees(row.totalPaise),
            row.currency,
            row.gatewayOrderId,
            row.payments.map((payment) => payment.gatewayPaymentId).join(' '),
          ]);
        }
        await write(chunk);
        count += rows.length;
        cursor = rows.at(-1)?.id;
        if (rows.length < CSV_BATCH) break;
      }
      return count;
    },
  };
}

export type AdminOrdersService = ReturnType<typeof createAdminOrdersService>;
