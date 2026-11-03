import { z } from 'zod';
import type { COURSE_STATUSES, ENROLLMENT_SOURCES } from '../constants/enums.js';
import type { REPORT_TIME_ZONE } from './admin.js';
import { rangeBoundSchema } from './admin.js';
import type { PaginationMeta } from './pagination.js';
import { paginationQuerySchema } from './pagination.js';

// Admin reports (docs/API.md §8 "Dashboard & reports", PRD §4.13 and §5). Every report takes an
// IST date range like GET /admin/overview (`from` inclusive, a date-only `to` includes that whole
// day; default: the last 30 IST days including today). Time series are grouped into IST calendar
// days, ISO weeks (Monday start) or calendar months. Each report also has a `.csv` variant with
// the same query (e.g. GET /admin/reports/revenue.csv).

export const REPORT_GROUP_BYS = ['day', 'week', 'month'] as const;
export type ReportGroupBy = (typeof REPORT_GROUP_BYS)[number];

/** GET /admin/reports/{revenue,enrollments,students/activity,refunds}[.csv] */
export const reportQuerySchema = z
  .object({
    from: rangeBoundSchema.optional(),
    to: rangeBoundSchema.optional(),
    groupBy: z.enum(REPORT_GROUP_BYS).default('day'),
  })
  .strict();
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export interface ReportRangeInfo {
  /** The resolved range: `from` inclusive, `to` exclusive (UTC instants). */
  from: string;
  to: string;
  timeZone: typeof REPORT_TIME_ZONE;
  groupBy: ReportGroupBy;
}

/** One period of a time series. */
export interface ReportPeriod {
  /** First IST calendar day of the period (YYYY-MM-DD): the day, the Monday, or the 1st. */
  period: string;
  /** The part of the period inside the range (UTC instants; first/last periods may be partial). */
  from: string;
  to: string;
}

// ─────────────── Revenue (PRD §5) ───────────────

export interface RevenueFigures {
  /** Σ Payment.amountPaise of payments that reached PAID, by capture time. */
  grossSalesPaise: number;
  capturedPayments: number;
  /** Σ Refund.amountPaise with status PROCESSED, by processed time. */
  refundsPaise: number;
  refundsProcessed: number;
  /** Gross sales − refunds (before Razorpay fees and GST on fees). */
  netCollectedPaise: number;
  /** Σ Order.discountPaise of orders paid in the period. */
  discountsGivenPaise: number;
  /** Orders paid in the period (zero-total orders included). */
  paidOrders: number;
}

export interface RevenueReport {
  range: ReportRangeInfo;
  currency: string;
  rows: (ReportPeriod & RevenueFigures)[];
  totals: RevenueFigures;
}

// ─────────────── Enrollments ───────────────

export type EnrollmentCounts = Record<(typeof ENROLLMENT_SOURCES)[number], number> & {
  total: number;
};

/** Enrollments created in each period (`enrolledAt`), by source; any status now. */
export interface EnrollmentsReport {
  range: ReportRangeInfo;
  rows: (ReportPeriod & EnrollmentCounts)[];
  totals: EnrollmentCounts;
}

// ─────────────── Student activity ───────────────

export interface StudentActivityFigures {
  /** Distinct students whose lesson progress changed in the period (watched or completed). */
  activeLearners: number;
  /** Lessons first completed in the period. */
  lessonsCompleted: number;
  /** STUDENT accounts created in the period. */
  newStudents: number;
}

export interface StudentActivityReport {
  range: ReportRangeInfo;
  rows: (ReportPeriod & StudentActivityFigures)[];
  /** `activeLearners` here counts each student once over the whole range. */
  totals: StudentActivityFigures;
}

// ─────────────── Refunds ───────────────

export interface RefundFigures {
  /** PROCESSED refunds by processed time. */
  refundsProcessed: number;
  refundsPaise: number;
  /** Refunds that failed at the gateway, by when they were requested. */
  refundsFailed: number;
}

export interface RefundsReport {
  range: ReportRangeInfo;
  currency: string;
  rows: (ReportPeriod & RefundFigures)[];
  totals: RefundFigures;
  /** Refunds still waiting for the gateway now (not range-bound). */
  pendingNow: { count: number; amountPaise: number };
}

// ─────────────── Courses: popularity and completion ───────────────

export const COURSE_REPORT_SORTS = [
  '-enrollments',
  'enrollments',
  '-revenue',
  'revenue',
  '-completion',
  'completion',
  'title',
  '-title',
] as const;
export type CourseReportSort = (typeof COURSE_REPORT_SORTS)[number];

/** GET /admin/reports/courses[.csv] and /admin/reports/completion[.csv] */
export const courseReportQuerySchema = paginationQuerySchema
  .extend({
    from: rangeBoundSchema.optional(),
    to: rangeBoundSchema.optional(),
    sort: z.enum(COURSE_REPORT_SORTS).default('-enrollments'),
  })
  .strict();
export type CourseReportQuery = z.infer<typeof courseReportQuerySchema>;

export interface CourseCompletionFigures {
  /**
   * Students who enrolled in the range (any source; revoked enrollments excluded), counted once
   * per course — the cohort that completion is measured on.
   */
  learners: number;
  /** Of `learners`, those who have now completed every published lesson. */
  completedLearners: number;
  /** completedLearners ÷ learners in % (one decimal); null when there are no learners. */
  completionPercent: number | null;
  /** Average course progress of `learners` now, in % (one decimal); null without learners. */
  averageProgressPercent: number | null;
}

export interface CourseReportRow extends CourseCompletionFigures {
  course: {
    id: string;
    title: string;
    slug: string;
    status: (typeof COURSE_STATUSES)[number];
  };
  /** Enrollments created in the range, any source. */
  enrollments: number;
  /** Σ OrderItem.finalPricePaise of this course's orders paid in the range (before refunds). */
  salesPaise: number;
  /** PROCESSED refunds in the range on this course's orders. */
  refundsPaise: number;
  /** salesPaise − refundsPaise. */
  netPaise: number;
  /** Published lessons now. */
  publishedLessons: number;
}

/** GET /admin/reports/courses — every course with activity or a published state, paginated. */
export interface CourseReport {
  range: Omit<ReportRangeInfo, 'groupBy'>;
  currency: string;
  data: CourseReportRow[];
  meta: PaginationMeta;
}

/** GET /admin/reports/completion — completion per course plus the overall rate. */
export interface CompletionReport {
  range: Omit<ReportRangeInfo, 'groupBy'>;
  data: (CourseCompletionFigures & { course: CourseReportRow['course'] })[];
  meta: PaginationMeta;
  totals: CourseCompletionFigures;
}
