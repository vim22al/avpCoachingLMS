import {
  buildPaginationMeta,
  type MyOrder,
  type MyOrderListQuery,
  type MyOrderListResponse,
} from '@avp/shared';
import type { OrderStatus, Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import type { AuthContext } from '../auth/auth-context.js';
import { toIso } from '../courses/course-helpers.js';

// The student's purchase history (docs/API.md §6 `GET /me/orders`, PRD §4.7). Read-only:
// orders are created by checkout in Phase 8. Always scoped to the session user.

export const myOrderSelect = {
  id: true,
  orderNumber: true,
  status: true,
  subtotalPaise: true,
  discountPaise: true,
  totalPaise: true,
  currency: true,
  createdAt: true,
  paidAt: true,
  items: {
    orderBy: { id: 'asc' },
    select: {
      courseId: true,
      courseTitleSnapshot: true,
      course: { select: { slug: true } },
      unitPricePaise: true,
      discountPaise: true,
      finalPricePaise: true,
    },
  },
} as const satisfies Prisma.OrderSelect;

type MyOrderRow = Prisma.OrderGetPayload<{ select: typeof myOrderSelect }>;

/** Orders that represent a completed purchase (shown as "recent purchases"). */
export const PURCHASED_ORDER_STATUSES: OrderStatus[] = ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'];

export function toMyOrder(row: MyOrderRow): MyOrder {
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    status: row.status,
    subtotalPaise: row.subtotalPaise,
    discountPaise: row.discountPaise,
    totalPaise: row.totalPaise,
    currency: row.currency,
    createdAt: row.createdAt.toISOString(),
    paidAt: toIso(row.paidAt),
    items: row.items.map((item) => ({
      courseId: item.courseId,
      courseTitle: item.courseTitleSnapshot,
      courseSlug: item.course.slug,
      unitPricePaise: item.unitPricePaise,
      discountPaise: item.discountPaise,
      finalPricePaise: item.finalPricePaise,
    })),
  };
}

export function createMyOrdersService({ prisma }: { prisma: PrismaClient }) {
  return {
    /** GET /me/orders — newest first, every status (failed attempts included). */
    async list(auth: AuthContext, query: MyOrderListQuery): Promise<MyOrderListResponse> {
      const where = { userId: auth.user.id } satisfies Prisma.OrderWhereInput;
      const [total, rows] = await Promise.all([
        prisma.order.count({ where }),
        prisma.order.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: myOrderSelect,
        }),
      ]);
      return { data: rows.map(toMyOrder), meta: buildPaginationMeta(query, total) };
    },

    /** The latest completed purchases (dashboard). */
    async recentPurchases(userId: string, take: number): Promise<MyOrder[]> {
      const rows = await prisma.order.findMany({
        where: { userId, status: { in: PURCHASED_ORDER_STATUSES } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take,
        select: myOrderSelect,
      });
      return rows.map(toMyOrder);
    },
  };
}

export type MyOrdersService = ReturnType<typeof createMyOrdersService>;
