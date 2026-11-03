import type {
  CompletionReport,
  CourseReport,
  CourseReportSort,
  EnrollmentsReport,
  RefundsReport,
  ReportGroupBy,
  RevenueReport,
  StudentActivityReport,
} from '@avp/shared';
import { API_BASE_PATH } from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';
import { queryString } from '../../lib/query-string';
import type { OverviewRange } from '../admin-overview/api';

// Admin reports (docs/API.md §8). Ranges are IST days (`to` included); every report has a
// `.csv` twin taking the same query, downloaded through a plain link (the session cookie goes
// along; a GET needs no CSRF token).

export interface TimeSeriesParams extends OverviewRange {
  groupBy: ReportGroupBy;
}

export interface CourseReportParams extends OverviewRange {
  sort: CourseReportSort;
  page: number;
  pageSize: number;
}

export const TIME_SERIES_REPORTS = {
  revenue: 'revenue',
  enrollments: 'enrollments',
  activity: 'students/activity',
  refunds: 'refunds',
} as const;
export type TimeSeriesReport = keyof typeof TIME_SERIES_REPORTS;

export interface TimeSeriesData {
  revenue: RevenueReport;
  enrollments: EnrollmentsReport;
  activity: StudentActivityReport;
  refunds: RefundsReport;
}

export const COURSE_REPORTS = { courses: 'courses', completion: 'completion' } as const;
export type CourseReportKind = keyof typeof COURSE_REPORTS;

const timeSeriesQuery = ({ from, to, groupBy }: TimeSeriesParams) =>
  queryString({ from, to, groupBy });
const courseQuery = ({ from, to, sort, page, pageSize }: CourseReportParams) =>
  queryString({ from, to, sort, page, pageSize });

export function fetchTimeSeries<K extends TimeSeriesReport>(
  report: K,
  params: TimeSeriesParams,
): Promise<TimeSeriesData[K]> {
  return apiData<TimeSeriesData[K]>(
    `/admin/reports/${TIME_SERIES_REPORTS[report]}${timeSeriesQuery(params)}`,
  );
}

export function fetchCourseReport(params: CourseReportParams): Promise<CourseReport> {
  return apiRequest<CourseReport>(`/admin/reports/courses${courseQuery(params)}`);
}

export function fetchCompletionReport(params: CourseReportParams): Promise<CompletionReport> {
  return apiRequest<CompletionReport>(`/admin/reports/completion${courseQuery(params)}`);
}

/** The CSV download of a time series, for the same range and grouping. */
export function timeSeriesCsvUrl(report: TimeSeriesReport, params: TimeSeriesParams): string {
  return `${API_BASE_PATH}/admin/reports/${TIME_SERIES_REPORTS[report]}.csv${timeSeriesQuery(params)}`;
}

/** The CSV download of a per-course report: every course in the range (not just this page). */
export function courseCsvUrl(
  report: CourseReportKind,
  { from, to, sort }: Pick<CourseReportParams, 'from' | 'to' | 'sort'>,
): string {
  return `${API_BASE_PATH}/admin/reports/${COURSE_REPORTS[report]}.csv${queryString({ from, to, sort })}`;
}

export const reportKeys = {
  all: ['admin', 'reports'] as const,
  timeSeries: (report: TimeSeriesReport, params: TimeSeriesParams) =>
    ['admin', 'reports', report, params] as const,
  courses: (report: CourseReportKind, params: CourseReportParams) =>
    ['admin', 'reports', report, params] as const,
};
