import {
  DEFAULT_CURRENCY,
  REPORT_TIME_ZONE,
  type AdminOverview,
  type AdminOverviewQuery,
} from '@avp/shared';
import type { OrderStatus, PaymentStatus, Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { resolveReportRange } from '../../utils/report-range.js';
import { orderListSelect, toListItem } from '../payments/admin-orders.service.js';

// GET /admin/overview — KPIs exactly as defined in docs/PRD.md §5. Every figure is one indexed
// aggregate (orders(status, createdAt), payments(status, createdAt), refunds(status,
// processedAt), users(role, status, createdAt), …), run in parallel. Ranges are half-open
// [from, to) in UTC instants; calendar days are IST (utils/report-range.ts).
//
// Interpretations (PRD §5 leaves these open):
// - Gross sales counts every payment that reached PAID — also ones refunded since — at its
//   capture time (`capturedAt`). Zero-total orders have no payment, so they add nothing.
// - Discounts given: orders paid in range (`paidAt`), whatever happened to them afterwards.
// - Settlement is not computed (fees/settlements are not stored); `notComputed` says so.
// - "Active learners" and checkout conversion are not in PRD §5; their definitions are in
//   packages/shared/src/schemas/admin.ts (AdminOverview).
// - "Paid without enrollment" is a to-do list for the admin, not a KPI: orders that took money
//   but where `fulfilOrder` (payments.service.ts) could not enroll the student.

/** Payment statuses a payment can only be in after it was captured. */
const REACHED_PAID: PaymentStatus[] = ['PAID', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED'];
/** Order statuses in which the shop still holds (some of) the student's money. */
const HOLDS_MONEY: OrderStatus[] = ['PAID', 'PARTIALLY_REFUNDED'];
const RECENT_ITEMS = 8;

/**
 * Orders that took money and never produced an enrollment. An order that did is not listed,
 * whatever happened to the enrollment since (expired, or revoked by an admin).
 */
export const paidWithoutEnrollmentWhere = {
  status: { in: HOLDS_MONEY },
  enrollments: { none: {} },
} satisfies Prisma.OrderWhereInput;

export function createOverviewService({ prisma }: { prisma: PrismaClient }) {
  return {
    async getOverview(query: AdminOverviewQuery, now = new Date()): Promise<AdminOverview> {
      const { from, to } = resolveReportRange(query, now);
      const inRange = { gte: from, lt: to };

      const [
        created,
        gross,
        refunds,
        paidOrders,
        freeOrders,
        discounts,
        failedPayments,
        dueOrders,
        duePaid,
        enrollmentsBySource,
        newStudents,
        activeRows,
        totalStudents,
        suspendedStudents,
        recentOrders,
        recentSignups,
        paidWithoutEnrollmentCount,
        paidWithoutEnrollment,
      ] = await Promise.all([
        prisma.order.aggregate({
          where: { createdAt: inRange },
          _sum: { totalPaise: true },
          _count: { _all: true },
        }),
        prisma.payment.aggregate({
          where: { status: { in: REACHED_PAID }, capturedAt: inRange },
          _sum: { amountPaise: true },
          _count: { _all: true },
        }),
        prisma.refund.aggregate({
          where: { status: 'PROCESSED', processedAt: inRange },
          _sum: { amountPaise: true },
          _count: { _all: true },
        }),
        prisma.order.count({ where: { paidAt: inRange, totalPaise: { gt: 0 } } }),
        prisma.order.count({ where: { paidAt: inRange, totalPaise: 0 } }),
        prisma.order.aggregate({ where: { paidAt: inRange }, _sum: { discountPaise: true } }),
        prisma.payment.count({ where: { status: 'FAILED', createdAt: inRange } }),
        prisma.order.count({ where: { createdAt: inRange, totalPaise: { gt: 0 } } }),
        prisma.order.count({
          where: { createdAt: inRange, totalPaise: { gt: 0 }, paidAt: { not: null } },
        }),
        prisma.enrollment.groupBy({
          by: ['source'],
          where: { enrolledAt: inRange },
          _count: { _all: true },
        }),
        prisma.user.count({ where: { role: 'STUDENT', createdAt: inRange } }),
        prisma.$queryRaw<{ total: bigint | number }[]>`
          SELECT COUNT(DISTINCT p.userId) AS total
          FROM lesson_progress p JOIN users u ON u.id = p.userId
          WHERE u.role = 'STUDENT' AND p.updatedAt >= ${from} AND p.updatedAt < ${to}`,
        prisma.user.count({ where: { role: 'STUDENT' } }),
        prisma.user.count({ where: { role: 'STUDENT', status: 'SUSPENDED' } }),
        prisma.order.findMany({
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: RECENT_ITEMS,
          select: orderListSelect,
        }),
        prisma.user.findMany({
          where: { role: 'STUDENT' },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: RECENT_ITEMS,
          select: { id: true, name: true, email: true, emailVerifiedAt: true, createdAt: true },
        }),
        prisma.order.count({ where: paidWithoutEnrollmentWhere }),
        prisma.order.findMany({
          where: paidWithoutEnrollmentWhere,
          orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
          take: RECENT_ITEMS,
          select: orderListSelect,
        }),
      ]);

      const grossSalesPaise = gross._sum.amountPaise ?? 0;
      const refundsPaise = refunds._sum.amountPaise ?? 0;
      const bySource = { PURCHASE: 0, FREE: 0, MANUAL: 0 };
      for (const row of enrollmentsBySource) bySource[row.source] = row._count._all;

      return {
        range: { from: from.toISOString(), to: to.toISOString(), timeZone: REPORT_TIME_ZONE },
        currency: DEFAULT_CURRENCY,
        sales: {
          orderValuePaise: created._sum.totalPaise ?? 0,
          ordersCreated: created._count._all,
          grossSalesPaise,
          capturedPayments: gross._count._all,
          refundsPaise,
          refundsProcessed: refunds._count._all,
          netCollectedPaise: grossSalesPaise - refundsPaise,
          discountsGivenPaise: discounts._sum.discountPaise ?? 0,
          settlementPaise: null,
        },
        orders: {
          paidOrders,
          freeOrders,
          failedPayments,
          checkoutConversionPercent:
            dueOrders === 0 ? null : Math.round((duePaid / dueOrders) * 1000) / 10,
        },
        enrollments: {
          newEnrollments: bySource.PURCHASE + bySource.FREE + bySource.MANUAL,
          bySource,
        },
        students: {
          newStudents,
          activeLearners: Number(activeRows[0]?.total ?? 0),
          totalStudents,
          suspendedStudents,
        },
        notComputed: ['settlement'],
        paidWithoutEnrollment: {
          count: paidWithoutEnrollmentCount,
          orders: paidWithoutEnrollment.map(toListItem),
        },
        recentOrders: recentOrders.map(toListItem),
        recentSignups: recentSignups.map((user) => ({
          id: user.id,
          name: user.name,
          email: user.email,
          emailVerified: user.emailVerifiedAt !== null,
          createdAt: user.createdAt.toISOString(),
        })),
      };
    },
  };
}

export type OverviewService = ReturnType<typeof createOverviewService>;
