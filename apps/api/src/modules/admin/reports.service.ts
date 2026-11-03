import { once } from 'node:events';
import type { Writable } from 'node:stream';
import {
  buildPaginationMeta,
  DEFAULT_CURRENCY,
  REPORT_TIME_ZONE,
  type CompletionReport,
  type CourseCompletionFigures,
  type CourseReport,
  type CourseReportQuery,
  type CourseReportRow,
  type EnrollmentCounts,
  type EnrollmentsReport,
  type RefundFigures,
  type RefundsReport,
  type ReportGroupBy,
  type ReportQuery,
  type ReportRangeInfo,
  type RevenueFigures,
  type RevenueReport,
  type StudentActivityFigures,
  type StudentActivityReport,
} from '@avp/shared';
import { Prisma, type PaymentStatus } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { csvRow, type CsvValue } from '../../utils/csv.js';
import { istBucketSql, reportPeriods } from '../../utils/report-buckets.js';
import { resolveReportRange, type ReportRange } from '../../utils/report-range.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';

// GET /admin/reports/* (docs/API.md §8, PRD §5; contracts in packages/shared/src/schemas/
// reports.ts). Figures use the same definitions as GET /admin/overview, grouped into IST days,
// weeks or months by SQL (utils/report-buckets.ts); every query is a range scan on an index of
// the timestamp it filters (orders.paidAt, payments.capturedAt, refunds(status, processedAt),
// enrollments.enrolledAt, lesson_progress.updatedAt / completedAt, users(role, status,
// createdAt)). Periods without data are listed with zeros.
//
// Course figures: sales are the order items of orders paid in the range (before refunds);
// refunds are attributed to the course of the refunded order (orders hold one course).
// Completion is measured on the cohort that enrolled in the range: of those students (revoked
// enrollments excluded), how many have now completed every published lesson.

const REACHED_PAID: PaymentStatus[] = ['PAID', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED'];
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

type Num = bigint | number | string | null;
const num = (value: Num | undefined): number =>
  value === null || value === undefined ? 0 : Number(value);
const percent1 = (part: number, whole: number): number | null =>
  whole === 0 ? null : Math.round((part / whole) * 1000) / 10;
const rupees = (paise: number): number => paise / 100;

function rangeInfo(range: ReportRange, groupBy: ReportGroupBy): ReportRangeInfo {
  return {
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    timeZone: REPORT_TIME_ZONE,
    groupBy,
  };
}

/** Rows keyed by period label → figures, filled with zeros for empty periods. */
function series<T extends object>(
  range: ReportRange,
  groupBy: ReportGroupBy,
  empty: () => T,
  fill: (periods: Map<string, T>) => void,
) {
  const periods = reportPeriods(range.from, range.to, groupBy);
  const byKey = new Map(periods.map((period) => [period.period, empty()]));
  fill(byKey);
  return periods.map((period) => ({ ...period, ...(byKey.get(period.period) ?? empty()) }));
}

function sumRows<F extends object>(rows: readonly F[], keys: (keyof F)[], empty: F): F {
  const total = { ...empty } as Record<keyof F, number>;
  for (const row of rows) {
    for (const key of keys) total[key] += row[key] as number;
  }
  return total as F;
}

const emptyRevenue = (): RevenueFigures => ({
  grossSalesPaise: 0,
  capturedPayments: 0,
  refundsPaise: 0,
  refundsProcessed: 0,
  netCollectedPaise: 0,
  discountsGivenPaise: 0,
  paidOrders: 0,
});
const emptyEnrollments = (): EnrollmentCounts => ({ PURCHASE: 0, FREE: 0, MANUAL: 0, total: 0 });
const emptyActivity = (): StudentActivityFigures => ({
  activeLearners: 0,
  lessonsCompleted: 0,
  newStudents: 0,
});
const emptyRefunds = (): RefundFigures => ({
  refundsProcessed: 0,
  refundsPaise: 0,
  refundsFailed: 0,
});

interface CourseFigures {
  enrollments: number;
  salesPaise: number;
  refundsPaise: number;
  learners: number;
  completedLearners: number;
  progressSum: number;
  publishedLessons: number;
}

function completionFigures(
  f: Pick<CourseFigures, 'learners' | 'completedLearners' | 'progressSum'>,
): CourseCompletionFigures {
  return {
    learners: f.learners,
    completedLearners: f.completedLearners,
    completionPercent: percent1(f.completedLearners, f.learners),
    averageProgressPercent: percent1(f.progressSum, f.learners),
  };
}

export function createReportsService({ prisma }: { prisma: PrismaClient }) {
  const bucket = (column: string, groupBy: ReportGroupBy) =>
    Prisma.raw(istBucketSql(column, groupBy));

  async function revenue(query: ReportQuery, now = new Date()): Promise<RevenueReport> {
    const range = resolveReportRange(query, now);
    const { from, to } = range;
    const g = query.groupBy;
    const [gross, refunds, orders] = await Promise.all([
      prisma.$queryRaw<{ k: string; amount: Num; n: Num }[]>`
        SELECT ${bucket('p.capturedAt', g)} AS k, SUM(p.amountPaise) AS amount, COUNT(*) AS n
        FROM payments p
        WHERE p.status IN (${Prisma.join(REACHED_PAID)}) AND p.capturedAt >= ${from} AND p.capturedAt < ${to}
        GROUP BY k`,
      prisma.$queryRaw<{ k: string; amount: Num; n: Num }[]>`
        SELECT ${bucket('r.processedAt', g)} AS k, SUM(r.amountPaise) AS amount, COUNT(*) AS n
        FROM refunds r
        WHERE r.status = 'PROCESSED' AND r.processedAt >= ${from} AND r.processedAt < ${to}
        GROUP BY k`,
      prisma.$queryRaw<{ k: string; discount: Num; n: Num }[]>`
        SELECT ${bucket('o.paidAt', g)} AS k, SUM(o.discountPaise) AS discount, COUNT(*) AS n
        FROM orders o
        WHERE o.paidAt >= ${from} AND o.paidAt < ${to}
        GROUP BY k`,
    ]);
    const rows = series(range, g, emptyRevenue, (byKey) => {
      for (const row of gross) {
        const entry = byKey.get(row.k);
        if (!entry) continue;
        entry.grossSalesPaise = num(row.amount);
        entry.capturedPayments = num(row.n);
      }
      for (const row of refunds) {
        const entry = byKey.get(row.k);
        if (!entry) continue;
        entry.refundsPaise = num(row.amount);
        entry.refundsProcessed = num(row.n);
      }
      for (const row of orders) {
        const entry = byKey.get(row.k);
        if (!entry) continue;
        entry.discountsGivenPaise = num(row.discount);
        entry.paidOrders = num(row.n);
      }
      for (const entry of byKey.values()) {
        entry.netCollectedPaise = entry.grossSalesPaise - entry.refundsPaise;
      }
    });
    const totals = sumRows(
      rows,
      [
        'grossSalesPaise',
        'capturedPayments',
        'refundsPaise',
        'refundsProcessed',
        'netCollectedPaise',
        'discountsGivenPaise',
        'paidOrders',
      ],
      emptyRevenue(),
    );
    return { range: rangeInfo(range, g), currency: DEFAULT_CURRENCY, rows, totals };
  }

  async function enrollments(query: ReportQuery, now = new Date()): Promise<EnrollmentsReport> {
    const range = resolveReportRange(query, now);
    const g = query.groupBy;
    const counts = await prisma.$queryRaw<{ k: string; source: string; n: Num }[]>`
      SELECT ${bucket('e.enrolledAt', g)} AS k, e.source AS source, COUNT(*) AS n
      FROM enrollments e
      WHERE e.enrolledAt >= ${range.from} AND e.enrolledAt < ${range.to}
      GROUP BY k, e.source`;
    const rows = series(range, g, emptyEnrollments, (byKey) => {
      for (const row of counts) {
        const entry = byKey.get(row.k);
        if (!entry || !(row.source in entry) || row.source === 'total') continue;
        entry[row.source as keyof EnrollmentCounts] += num(row.n);
        entry.total += num(row.n);
      }
    });
    const totals = sumRows(rows, ['PURCHASE', 'FREE', 'MANUAL', 'total'], emptyEnrollments());
    return { range: rangeInfo(range, g), rows, totals };
  }

  async function studentActivity(
    query: ReportQuery,
    now = new Date(),
  ): Promise<StudentActivityReport> {
    const range = resolveReportRange(query, now);
    const { from, to } = range;
    const g = query.groupBy;
    const [active, activeTotal, completed, signups] = await Promise.all([
      prisma.$queryRaw<{ k: string; n: Num }[]>`
        SELECT ${bucket('p.updatedAt', g)} AS k, COUNT(DISTINCT p.userId) AS n
        FROM lesson_progress p JOIN users u ON u.id = p.userId
        WHERE u.role = 'STUDENT' AND p.updatedAt >= ${from} AND p.updatedAt < ${to}
        GROUP BY k`,
      prisma.$queryRaw<{ n: Num }[]>`
        SELECT COUNT(DISTINCT p.userId) AS n
        FROM lesson_progress p JOIN users u ON u.id = p.userId
        WHERE u.role = 'STUDENT' AND p.updatedAt >= ${from} AND p.updatedAt < ${to}`,
      prisma.$queryRaw<{ k: string; n: Num }[]>`
        SELECT ${bucket('p.completedAt', g)} AS k, COUNT(*) AS n
        FROM lesson_progress p JOIN users u ON u.id = p.userId
        WHERE u.role = 'STUDENT' AND p.completedAt >= ${from} AND p.completedAt < ${to}
        GROUP BY k`,
      prisma.$queryRaw<{ k: string; n: Num }[]>`
        SELECT ${bucket('u.createdAt', g)} AS k, COUNT(*) AS n
        FROM users u
        WHERE u.role = 'STUDENT' AND u.createdAt >= ${from} AND u.createdAt < ${to}
        GROUP BY k`,
    ]);
    const rows = series(range, g, emptyActivity, (byKey) => {
      for (const row of active) {
        const entry = byKey.get(row.k);
        if (entry) entry.activeLearners = num(row.n);
      }
      for (const row of completed) {
        const entry = byKey.get(row.k);
        if (entry) entry.lessonsCompleted = num(row.n);
      }
      for (const row of signups) {
        const entry = byKey.get(row.k);
        if (entry) entry.newStudents = num(row.n);
      }
    });
    const totals = sumRows(rows, ['lessonsCompleted', 'newStudents'], emptyActivity());
    totals.activeLearners = num(activeTotal[0]?.n);
    return { range: rangeInfo(range, g), rows, totals };
  }

  async function refunds(query: ReportQuery, now = new Date()): Promise<RefundsReport> {
    const range = resolveReportRange(query, now);
    const { from, to } = range;
    const g = query.groupBy;
    const [processed, failed, pending] = await Promise.all([
      prisma.$queryRaw<{ k: string; amount: Num; n: Num }[]>`
        SELECT ${bucket('r.processedAt', g)} AS k, SUM(r.amountPaise) AS amount, COUNT(*) AS n
        FROM refunds r
        WHERE r.status = 'PROCESSED' AND r.processedAt >= ${from} AND r.processedAt < ${to}
        GROUP BY k`,
      prisma.$queryRaw<{ k: string; n: Num }[]>`
        SELECT ${bucket('r.createdAt', g)} AS k, COUNT(*) AS n
        FROM refunds r
        WHERE r.status = 'FAILED' AND r.createdAt >= ${from} AND r.createdAt < ${to}
        GROUP BY k`,
      prisma.refund.aggregate({
        where: { status: 'PENDING' },
        _sum: { amountPaise: true },
        _count: { _all: true },
      }),
    ]);
    const rows = series(range, g, emptyRefunds, (byKey) => {
      for (const row of processed) {
        const entry = byKey.get(row.k);
        if (!entry) continue;
        entry.refundsPaise = num(row.amount);
        entry.refundsProcessed = num(row.n);
      }
      for (const row of failed) {
        const entry = byKey.get(row.k);
        if (entry) entry.refundsFailed = num(row.n);
      }
    });
    const totals = sumRows(
      rows,
      ['refundsProcessed', 'refundsPaise', 'refundsFailed'],
      emptyRefunds(),
    );
    return {
      range: rangeInfo(range, g),
      currency: DEFAULT_CURRENCY,
      rows,
      totals,
      pendingNow: { count: pending._count._all, amountPaise: pending._sum.amountPaise ?? 0 },
    };
  }

  /** Every course's figures for the range (sorted, not paginated). */
  async function courseRows(query: CourseReportQuery, now: Date) {
    const range = resolveReportRange(query, now);
    const { from, to } = range;
    const [courses, enrolled, sales, refunded, lessons, cohort] = await Promise.all([
      prisma.course.findMany({
        select: { id: true, title: true, slug: true, status: true },
      }),
      prisma.enrollment.groupBy({
        by: ['courseId'],
        where: { enrolledAt: { gte: from, lt: to } },
        _count: { _all: true },
      }),
      prisma.$queryRaw<{ courseId: string; amount: Num }[]>`
        SELECT oi.courseId AS courseId, SUM(oi.finalPricePaise) AS amount
        FROM orders o JOIN order_items oi ON oi.orderId = o.id
        WHERE o.paidAt >= ${from} AND o.paidAt < ${to}
        GROUP BY oi.courseId`,
      prisma.$queryRaw<{ courseId: string; amount: Num }[]>`
        SELECT oi.courseId AS courseId, SUM(r.amountPaise) AS amount
        FROM refunds r
          JOIN payments p ON p.id = r.paymentId
          JOIN order_items oi ON oi.orderId = p.orderId
        WHERE r.status = 'PROCESSED' AND r.processedAt >= ${from} AND r.processedAt < ${to}
        GROUP BY oi.courseId`,
      prisma.lesson.groupBy({
        by: ['courseId'],
        where: { isPublished: true, archivedAt: null },
        _count: { _all: true },
      }),
      prisma.$queryRaw<{ courseId: string; learners: Num; completed: Num; progressSum: Num }[]>`
        SELECT c.courseId AS courseId,
               COUNT(*) AS learners,
               SUM(CASE WHEN t.total > 0 AND c.done >= t.total THEN 1 ELSE 0 END) AS completed,
               -- Sum of each learner's progress fraction (0–1); ÷ learners = average.
               SUM(CASE WHEN t.total > 0 THEN LEAST(c.done / t.total, 1) ELSE 0 END)
                 AS progressSum
        FROM (
          SELECT e.courseId, e.userId,
                 (SELECT COUNT(*)
                  FROM lesson_progress lp JOIN lessons l ON l.id = lp.lessonId
                  WHERE lp.userId = e.userId AND l.courseId = e.courseId AND lp.completed = 1
                    AND l.isPublished = 1 AND l.archivedAt IS NULL) AS done
          FROM (SELECT DISTINCT courseId, userId FROM enrollments
                WHERE status <> 'REVOKED' AND enrolledAt >= ${from} AND enrolledAt < ${to}) e
        ) c
        LEFT JOIN (SELECT courseId, COUNT(*) AS total FROM lessons
                   WHERE isPublished = 1 AND archivedAt IS NULL GROUP BY courseId) t
          ON t.courseId = c.courseId
        GROUP BY c.courseId`,
    ]);

    const figures = new Map<string, CourseFigures>(
      courses.map((course) => [
        course.id,
        {
          enrollments: 0,
          salesPaise: 0,
          refundsPaise: 0,
          learners: 0,
          completedLearners: 0,
          progressSum: 0,
          publishedLessons: 0,
        },
      ]),
    );
    for (const row of enrolled) {
      const entry = figures.get(row.courseId);
      if (entry) entry.enrollments = row._count._all;
    }
    for (const row of sales) {
      const entry = figures.get(row.courseId);
      if (entry) entry.salesPaise = num(row.amount);
    }
    for (const row of refunded) {
      const entry = figures.get(row.courseId);
      if (entry) entry.refundsPaise = num(row.amount);
    }
    for (const row of lessons) {
      const entry = figures.get(row.courseId);
      if (entry) entry.publishedLessons = row._count._all;
    }
    for (const row of cohort) {
      const entry = figures.get(row.courseId);
      if (!entry) continue;
      entry.learners = num(row.learners);
      entry.completedLearners = num(row.completed);
      entry.progressSum = num(row.progressSum);
    }

    const rows: (CourseReportRow & { progressSum: number })[] = courses
      .map((course) => {
        const f = figures.get(course.id) ?? {
          enrollments: 0,
          salesPaise: 0,
          refundsPaise: 0,
          learners: 0,
          completedLearners: 0,
          progressSum: 0,
          publishedLessons: 0,
        };
        return {
          course,
          enrollments: f.enrollments,
          salesPaise: f.salesPaise,
          refundsPaise: f.refundsPaise,
          netPaise: f.salesPaise - f.refundsPaise,
          publishedLessons: f.publishedLessons,
          progressSum: f.progressSum,
          ...completionFigures(f),
        };
      })
      // Drafts appear only when they have figures in the range.
      .filter(
        (row) =>
          row.course.status !== 'DRAFT' ||
          row.enrollments > 0 ||
          row.salesPaise > 0 ||
          row.refundsPaise > 0 ||
          row.learners > 0,
      );

    const direction = query.sort.startsWith('-') ? -1 : 1;
    const key = query.sort.replace(/^-/, '');
    const value = (row: CourseReportRow): number | string => {
      switch (key) {
        case 'enrollments':
          return row.enrollments;
        case 'revenue':
          return row.netPaise;
        case 'completion':
          return row.completionPercent ?? -1;
        default:
          return row.course.title.toLowerCase();
      }
    };
    rows.sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv));
      return cmp !== 0 ? cmp * direction : a.course.title.localeCompare(b.course.title);
    });
    return { range, rows };
  }

  const withoutGroupBy = (range: ReportRange): Omit<ReportRangeInfo, 'groupBy'> => ({
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    timeZone: REPORT_TIME_ZONE,
  });

  async function courses(query: CourseReportQuery, now = new Date()): Promise<CourseReport> {
    const { range, rows } = await courseRows(query, now);
    const page = rows.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
    return {
      range: withoutGroupBy(range),
      currency: DEFAULT_CURRENCY,
      data: page.map(({ progressSum: _progressSum, ...row }) => row),
      meta: buildPaginationMeta(query, rows.length),
    };
  }

  async function completion(query: CourseReportQuery, now = new Date()): Promise<CompletionReport> {
    const { range, rows } = await courseRows(query, now);
    const page = rows.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
    const totals = rows.reduce(
      (sum, row) => ({
        learners: sum.learners + row.learners,
        completedLearners: sum.completedLearners + row.completedLearners,
        progressSum: sum.progressSum + row.progressSum,
      }),
      { learners: 0, completedLearners: 0, progressSum: 0 },
    );
    return {
      range: withoutGroupBy(range),
      data: page.map((row) => ({
        course: row.course,
        learners: row.learners,
        completedLearners: row.completedLearners,
        completionPercent: row.completionPercent,
        averageProgressPercent: row.averageProgressPercent,
      })),
      meta: buildPaginationMeta(query, rows.length),
      totals: completionFigures(totals),
    };
  }

  // ─────────────── CSV ───────────────

  type CsvReport =
    'revenue' | 'enrollments' | 'students-activity' | 'refunds' | 'courses' | 'completion';

  async function csvLines(
    report: CsvReport,
    query: ReportQuery | CourseReportQuery,
    now: Date,
  ): Promise<CsvValue[][]> {
    const periodHead = ['Period start (IST)', 'From (UTC)', 'To (UTC)'];
    const period = (row: { period: string; from: string; to: string }) => [
      row.period,
      row.from,
      row.to,
    ];
    switch (report) {
      case 'revenue': {
        const data = await revenue(query as ReportQuery, now);
        return [
          [
            ...periodHead,
            'Gross sales (INR)',
            'Captured payments',
            'Refunds (INR)',
            'Refunds processed',
            'Net collected (INR)',
            'Discounts given (INR)',
            'Paid orders',
          ],
          ...data.rows.map((row) => [
            ...period(row),
            rupees(row.grossSalesPaise),
            row.capturedPayments,
            rupees(row.refundsPaise),
            row.refundsProcessed,
            rupees(row.netCollectedPaise),
            rupees(row.discountsGivenPaise),
            row.paidOrders,
          ]),
        ];
      }
      case 'enrollments': {
        const data = await enrollments(query as ReportQuery, now);
        return [
          [...periodHead, 'Purchase', 'Free', 'Manual', 'Total'],
          ...data.rows.map((row) => [
            ...period(row),
            row.PURCHASE,
            row.FREE,
            row.MANUAL,
            row.total,
          ]),
        ];
      }
      case 'students-activity': {
        const data = await studentActivity(query as ReportQuery, now);
        return [
          [...periodHead, 'Active learners', 'Lessons completed', 'New students'],
          ...data.rows.map((row) => [
            ...period(row),
            row.activeLearners,
            row.lessonsCompleted,
            row.newStudents,
          ]),
        ];
      }
      case 'refunds': {
        const data = await refunds(query as ReportQuery, now);
        return [
          [...periodHead, 'Refunds processed', 'Refunded (INR)', 'Refunds failed'],
          ...data.rows.map((row) => [
            ...period(row),
            row.refundsProcessed,
            rupees(row.refundsPaise),
            row.refundsFailed,
          ]),
        ];
      }
      case 'courses':
      case 'completion': {
        const { rows } = await courseRows(query as CourseReportQuery, now);
        return [
          [
            'Course',
            'Slug',
            'Status',
            'Enrollments',
            'Sales (INR)',
            'Refunds (INR)',
            'Net (INR)',
            'Published lessons',
            'Learners (cohort)',
            'Completed',
            'Completion %',
            'Average progress %',
          ],
          ...rows.map((row) => [
            row.course.title,
            row.course.slug,
            row.course.status,
            row.enrollments,
            rupees(row.salesPaise),
            rupees(row.refundsPaise),
            rupees(row.netPaise),
            row.publishedLessons,
            row.learners,
            row.completedLearners,
            row.completionPercent,
            row.averageProgressPercent,
          ]),
        ];
      }
    }
  }

  return {
    revenue,
    enrollments,
    studentActivity,
    refunds,
    courses,
    completion,

    /**
     * GET /admin/reports/<report>.csv — the report's rows as formula-safe CSV (utils/csv.ts),
     * money in rupees. Audit-logged like the orders export.
     */
    async exportCsv(
      auth: AuthContext,
      report: CsvReport,
      query: ReportQuery | CourseReportQuery,
      out: Writable,
      meta: RequestMeta,
      now = new Date(),
    ): Promise<void> {
      const lines = await csvLines(report, query, now);
      await recordAudit(prisma, {
        actorUserId: auth.user.id,
        action: 'reports.export',
        entityType: 'Report',
        entityId: report,
        metadata: { ...query },
        meta,
      });
      let chunk = BYTE_ORDER_MARK;
      for (const line of lines) chunk += csvRow(line);
      if (!out.write(chunk)) await once(out, 'drain');
    },
  };
}

export type ReportsService = ReturnType<typeof createReportsService>;
