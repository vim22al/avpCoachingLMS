import type {
  CompletionReport,
  CourseCompletionFigures,
  CourseReport,
  CourseReportRow,
  CourseReportSort,
  EnrollmentCounts,
  RefundFigures,
  ReportGroupBy,
  ReportPeriod,
  RevenueFigures,
  StudentActivityFigures,
} from '@avp/shared';
import {
  COURSE_REPORT_SORTS,
  formatPaise,
  formatSignedPaise,
  MAX_PAGE,
  REPORT_GROUP_BYS,
} from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { buttonClasses } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Select } from '../../components/ui/Input';
import { Pagination } from '../../components/ui/Pagination';
import { Skeleton } from '../../components/ui/Skeleton';
import { Table, type TableColumn } from '../../components/ui/Table';
import { formatRange, readRange } from '../../features/admin-overview/range';
import { RangePicker, withRangeParams } from '../../features/admin-overview/RangePicker';
import { StatusBadge } from '../../features/admin-courses/labels';
import {
  courseCsvUrl,
  fetchCompletionReport,
  fetchCourseReport,
  fetchTimeSeries,
  reportKeys,
  timeSeriesCsvUrl,
  type CourseReportKind,
  type CourseReportParams,
  type TimeSeriesData,
  type TimeSeriesParams,
  type TimeSeriesReport,
} from '../../features/admin-reports/api';
import { BarChart, type ChartSeries } from '../../features/admin-reports/BarChart';
import { axisLabel, count, percent, periodLabel } from '../../features/admin-reports/format';
import { usePageTitle } from '../../hooks/usePageTitle';
import { cn } from '../../lib/cn';

export const REPORT_PAGE_SIZE = 20;

const REPORT_TABS = [
  { value: 'revenue', label: 'Revenue' },
  { value: 'enrollments', label: 'Enrollments' },
  { value: 'activity', label: 'Student activity' },
  { value: 'refunds', label: 'Refunds' },
  { value: 'courses', label: 'Courses' },
  { value: 'completion', label: 'Completion' },
] as const;
type ReportTab = (typeof REPORT_TABS)[number]['value'];

const GROUP_BY_LABELS: Record<ReportGroupBy, string> = {
  day: 'Day',
  week: 'Week (Monday start)',
  month: 'Month',
};

const SORT_LABELS: Record<CourseReportSort, string> = {
  '-enrollments': 'Most enrollments',
  enrollments: 'Fewest enrollments',
  '-revenue': 'Highest revenue',
  revenue: 'Lowest revenue',
  '-completion': 'Highest completion',
  completion: 'Lowest completion',
  title: 'Title A–Z',
  '-title': 'Title Z–A',
};

const PALETTE = [
  { fillClass: 'fill-primary', swatchClass: 'bg-primary' },
  { fillClass: 'fill-danger', swatchClass: 'bg-danger' },
  { fillClass: 'fill-success', swatchClass: 'bg-success' },
  { fillClass: 'fill-secondary', swatchClass: 'bg-secondary' },
] as const;

function oneOf<T extends string>(values: readonly T[], value: string | null): T | undefined {
  return (values as readonly (string | null)[]).includes(value) ? (value as T) : undefined;
}

function readParams(searchParams: URLSearchParams) {
  const page = Number(searchParams.get('page'));
  return {
    report:
      oneOf<ReportTab>(
        REPORT_TABS.map((tab) => tab.value),
        searchParams.get('report'),
      ) ?? 'revenue',
    groupBy: oneOf<ReportGroupBy>(REPORT_GROUP_BYS, searchParams.get('groupBy')) ?? 'day',
    sort: oneOf<CourseReportSort>(COURSE_REPORT_SORTS, searchParams.get('sort')) ?? '-enrollments',
    page: Number.isInteger(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1,
  };
}

function CsvLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} download className={buttonClasses('secondary', 'sm')}>
      <Download aria-hidden="true" className="size-4" />
      Download CSV<span className="sr-only"> of the {label} report</span>
    </a>
  );
}

function Tiles({ items }: { items: { label: string; value: ReactNode; hint?: string }[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((item) => (
        <li
          key={item.label}
          className="flex flex-col gap-1 rounded-xl border border-border bg-surface p-4"
        >
          <span className="text-sm font-medium text-muted">{item.label}</span>
          <span className="text-2xl font-bold text-ink tabular-nums">{item.value}</span>
          {item.hint && <span className="text-xs text-muted">{item.hint}</span>}
        </li>
      ))}
    </ul>
  );
}

function LoadingBlock({ label }: { label: string }) {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">Loading {label}</span>
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-52 w-full" />
    </div>
  );
}

// ─────────────── Time series ───────────────

interface Metric<Figures> {
  key: string;
  label: string;
  value: (figures: Figures) => number;
  money?: boolean;
  /** Drawn in the chart (all charted metrics share one unit). */
  chart?: boolean;
}

function TimeSeriesView<Figures>({
  title,
  rows,
  totals,
  metrics,
  groupBy,
  csvHref,
  notice,
}: {
  title: string;
  rows: (ReportPeriod & Figures)[];
  totals: Figures;
  metrics: Metric<Figures>[];
  groupBy: ReportGroupBy;
  csvHref: string;
  notice?: ReactNode;
}) {
  const show = (metric: Metric<Figures>, figures: Figures) => {
    const value = metric.value(figures);
    // Signed: net collected goes below zero when refunds of earlier sales outweigh new ones.
    return metric.money ? formatSignedPaise(value) : count(value);
  };
  const charted = metrics.filter((metric) => metric.chart);
  const money = charted.some((metric) => metric.money);
  const series: ChartSeries[] = charted.map((metric, index) => ({
    key: metric.key,
    label: metric.label,
    values: rows.map((row) => metric.value(row)),
    ...(PALETTE[index % PALETTE.length] ?? PALETTE[0]),
  }));
  const columns: TableColumn<ReportPeriod & Figures>[] = [
    {
      key: 'period',
      header: 'Period',
      render: (row) => (
        <span className="whitespace-nowrap">{periodLabel(row.period, groupBy)}</span>
      ),
    },
    ...metrics.map((metric) => ({
      key: metric.key,
      header: metric.label,
      className: 'text-right tabular-nums',
      render: (row: ReportPeriod & Figures) => show(metric, row),
    })),
  ];

  return (
    <section aria-labelledby="report-heading" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="report-heading" className="text-lg font-semibold text-ink">
          {title}
        </h2>
        <CsvLink href={csvHref} label={title} />
      </div>
      <Tiles
        items={metrics.map((metric) => ({
          label: `${metric.label} (total)`,
          value: show(metric, totals),
        }))}
      />
      {notice}
      {rows.length > 0 && charted.length > 0 && (
        <BarChart
          title={`${title} by ${groupBy}`}
          labels={rows.map((row) => axisLabel(row.period, groupBy))}
          series={series}
          format={money ? formatSignedPaise : count}
        />
      )}
      <Table
        caption={`${title} by ${groupBy}`}
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.period}
        emptyTitle="No data in this range"
      />
    </section>
  );
}

const REVENUE_METRICS: Metric<RevenueFigures>[] = [
  { key: 'gross', label: 'Gross sales', value: (f) => f.grossSalesPaise, money: true, chart: true },
  { key: 'refunds', label: 'Refunds', value: (f) => f.refundsPaise, money: true, chart: true },
  {
    key: 'net',
    label: 'Net collected',
    value: (f) => f.netCollectedPaise,
    money: true,
    chart: true,
  },
  { key: 'discounts', label: 'Discounts given', value: (f) => f.discountsGivenPaise, money: true },
  { key: 'paidOrders', label: 'Paid orders', value: (f) => f.paidOrders },
];

const ENROLLMENT_METRICS: Metric<EnrollmentCounts>[] = [
  { key: 'purchase', label: 'Bought', value: (f) => f.PURCHASE, chart: true },
  { key: 'free', label: 'Free', value: (f) => f.FREE, chart: true },
  { key: 'manual', label: 'Manual', value: (f) => f.MANUAL, chart: true },
  { key: 'total', label: 'Total', value: (f) => f.total },
];

const ACTIVITY_METRICS: Metric<StudentActivityFigures>[] = [
  { key: 'active', label: 'Active learners', value: (f) => f.activeLearners, chart: true },
  { key: 'completed', label: 'Lessons completed', value: (f) => f.lessonsCompleted, chart: true },
  { key: 'new', label: 'New students', value: (f) => f.newStudents, chart: true },
];

const REFUND_METRICS: Metric<RefundFigures>[] = [
  { key: 'amount', label: 'Refunded', value: (f) => f.refundsPaise, money: true, chart: true },
  { key: 'processed', label: 'Refunds processed', value: (f) => f.refundsProcessed },
  { key: 'failed', label: 'Refunds failed', value: (f) => f.refundsFailed },
];

const TIME_SERIES_TITLES: Record<TimeSeriesReport, string> = {
  revenue: 'Revenue',
  enrollments: 'Enrollments by source',
  activity: 'Student activity',
  refunds: 'Refunds',
};

function TimeSeriesReportView({
  report,
  params,
}: {
  report: TimeSeriesReport;
  params: TimeSeriesParams;
}) {
  const query = useQuery({
    queryKey: reportKeys.timeSeries(report, params),
    queryFn: (): Promise<TimeSeriesData[TimeSeriesReport]> => fetchTimeSeries(report, params),
    // Keep the old figures on screen while the range changes, never another report's.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === report ? previous : undefined,
  });
  const title = TIME_SERIES_TITLES[report];
  if (query.isPending) return <LoadingBlock label={`the ${title.toLowerCase()} report`} />;
  if (query.isError) {
    return (
      <ErrorState
        title="We couldn't load this report"
        message="Check your connection and try again."
        onRetry={() => void query.refetch()}
      />
    );
  }
  const common = { title, groupBy: params.groupBy, csvHref: timeSeriesCsvUrl(report, params) };
  let content: ReactNode;
  if (report === 'refunds') {
    const data = query.data as TimeSeriesData['refunds'];
    content = (
      <TimeSeriesView
        {...common}
        rows={data.rows}
        totals={data.totals}
        metrics={REFUND_METRICS}
        notice={
          data.pendingNow.count > 0 && (
            <Alert variant="info">
              {count(data.pendingNow.count)} refund
              {data.pendingNow.count === 1 ? ' is' : 's are'} still waiting for the payment gateway
              ({formatPaise(data.pendingNow.amountPaise)}), not counted above.
            </Alert>
          )
        }
      />
    );
  } else if (report === 'revenue') {
    const data = query.data as TimeSeriesData['revenue'];
    content = (
      <TimeSeriesView
        {...common}
        rows={data.rows}
        totals={data.totals}
        metrics={REVENUE_METRICS}
        notice={
          <p className="text-sm text-muted">
            Net collected is gross sales minus refunds, before Razorpay fees and GST on fees.
          </p>
        }
      />
    );
  } else if (report === 'activity') {
    const data = query.data as TimeSeriesData['activity'];
    content = (
      <TimeSeriesView
        {...common}
        rows={data.rows}
        totals={data.totals}
        metrics={ACTIVITY_METRICS}
        notice={
          <p className="text-sm text-muted">
            The active learners total counts each student once over the whole range.
          </p>
        }
      />
    );
  } else {
    const data = query.data as TimeSeriesData['enrollments'];
    content = (
      <TimeSeriesView
        {...common}
        rows={data.rows}
        totals={data.totals}
        metrics={ENROLLMENT_METRICS}
      />
    );
  }
  return (
    <div
      className={cn(query.isPlaceholderData && 'opacity-60')}
      aria-busy={query.isPlaceholderData || undefined}
    >
      {content}
    </div>
  );
}

// ─────────────── Per course ───────────────

function CourseCell({ course }: { course: CourseReportRow['course'] }) {
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2 md:justify-start">
      <Link
        to={`/admin/courses/${encodeURIComponent(course.id)}`}
        className="font-semibold text-primary hover:underline"
      >
        {course.title}
      </Link>
      {course.status !== 'PUBLISHED' && <StatusBadge status={course.status} />}
    </span>
  );
}

const num = 'text-right tabular-nums';

const COURSE_COLUMNS: TableColumn<CourseReportRow>[] = [
  { key: 'course', header: 'Course', render: (row) => <CourseCell course={row.course} /> },
  {
    key: 'enrollments',
    header: 'Enrollments',
    className: num,
    render: (r) => count(r.enrollments),
  },
  { key: 'sales', header: 'Sales', className: num, render: (r) => formatPaise(r.salesPaise) },
  {
    key: 'refunds',
    header: 'Refunds',
    className: num,
    hideOnMobile: true,
    render: (r) => formatPaise(r.refundsPaise),
  },
  { key: 'net', header: 'Net', className: num, render: (r) => formatSignedPaise(r.netPaise) },
  {
    key: 'completion',
    header: 'Completion',
    className: num,
    render: (r) => percent(r.completionPercent),
  },
  {
    key: 'lessons',
    header: 'Published lessons',
    className: num,
    hideOnMobile: true,
    render: (r) => count(r.publishedLessons),
  },
];

type CompletionRow = CompletionReport['data'][number];

const COMPLETION_COLUMNS: TableColumn<CompletionRow>[] = [
  { key: 'course', header: 'Course', render: (row) => <CourseCell course={row.course} /> },
  { key: 'learners', header: 'Learners', className: num, render: (r) => count(r.learners) },
  {
    key: 'completed',
    header: 'Completed',
    className: num,
    render: (r) => count(r.completedLearners),
  },
  {
    key: 'completion',
    header: 'Completion rate',
    className: num,
    render: (r) => percent(r.completionPercent),
  },
  {
    key: 'progress',
    header: 'Average progress',
    className: num,
    render: (r) => percent(r.averageProgressPercent),
  },
];

function completionTiles(totals: CourseCompletionFigures) {
  return [
    { label: 'Learners', value: count(totals.learners), hint: 'Enrolled in this range' },
    { label: 'Completed', value: count(totals.completedLearners) },
    { label: 'Completion rate', value: percent(totals.completionPercent) },
    { label: 'Average progress', value: percent(totals.averageProgressPercent) },
  ];
}

function CourseReportView({
  report,
  params,
  onSort,
  hrefForPage,
}: {
  report: CourseReportKind;
  params: CourseReportParams;
  onSort: (sort: CourseReportSort) => void;
  hrefForPage: (page: number) => string;
}) {
  const query = useQuery<CourseReport | CompletionReport>({
    queryKey: reportKeys.courses(report, params),
    queryFn: () =>
      report === 'courses' ? fetchCourseReport(params) : fetchCompletionReport(params),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === report ? previous : undefined,
  });
  const title = report === 'courses' ? 'Course popularity' : 'Course completion';

  return (
    <section aria-labelledby="report-heading" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="report-heading" className="text-lg font-semibold text-ink">
          {title}
        </h2>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Sort" className="w-52">
            {(field) => (
              <Select
                {...field}
                value={params.sort}
                onChange={(event) => onSort(event.target.value as CourseReportSort)}
              >
                {COURSE_REPORT_SORTS.map((sort) => (
                  <option key={sort} value={sort}>
                    {SORT_LABELS[sort]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <CsvLink href={courseCsvUrl(report, params)} label={title} />
        </div>
      </div>
      <p className="text-sm text-muted">
        Learners are the students who enrolled in the range; completion is measured on them now.
      </p>
      {query.isError ? (
        <ErrorState
          title="We couldn't load this report"
          message="Check your connection and try again."
          onRetry={() => void query.refetch()}
        />
      ) : (
        <div
          className={cn('flex flex-col gap-6', query.isPlaceholderData && 'opacity-60')}
          aria-busy={query.isPlaceholderData || undefined}
        >
          {query.data && 'totals' in query.data && (
            <Tiles items={completionTiles(query.data.totals)} />
          )}
          {report === 'courses' ? (
            <Table
              caption={title}
              columns={COURSE_COLUMNS}
              rows={query.data && !('totals' in query.data) ? query.data.data : []}
              getRowKey={(row) => row.course.id}
              loading={query.isPending}
              emptyTitle="No course activity in this range"
            />
          ) : (
            <Table
              caption={title}
              columns={COMPLETION_COLUMNS}
              rows={query.data && 'totals' in query.data ? query.data.data : []}
              getRowKey={(row) => row.course.id}
              loading={query.isPending}
              emptyTitle="No learners enrolled in this range"
            />
          )}
          {query.data && (
            <Pagination
              label="Report pages"
              page={query.data.meta.page}
              totalPages={query.data.meta.totalPages}
              hrefForPage={hrefForPage}
            />
          )}
        </div>
      )}
    </section>
  );
}

/** /admin/reports — revenue, enrollments, activity, refunds and per-course reports (PRD §5). */
export function AdminReportsPage() {
  usePageTitle('Reports');
  const [searchParams, setSearchParams] = useSearchParams();
  const { preset, range } = readRange(searchParams);
  const params = readParams(searchParams);
  const timeSeries = params.report !== 'courses' && params.report !== 'completion';

  const href = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const text = next.toString();
    return text ? `/admin/reports?${text}` : '/admin/reports';
  };
  const update = (changes: Record<string, string | null>) =>
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      next.delete('page');
      return next;
    });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold text-ink">Reports</h1>
        <p className="text-sm text-muted">{formatRange(range)} · days in India Standard Time</p>
      </div>

      <nav aria-label="Reports" className="flex gap-1 overflow-x-auto border-b border-border">
        {REPORT_TABS.map((tab) => {
          const current = tab.value === params.report;
          return (
            <Link
              key={tab.value}
              to={href({ report: tab.value === 'revenue' ? null : tab.value, page: null })}
              aria-current={current ? 'page' : undefined}
              className={cn(
                '-mb-px flex h-11 shrink-0 items-center border-b-2 px-4 text-sm font-semibold',
                current
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted hover:text-ink',
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>

      <RangePicker
        preset={preset}
        range={range}
        onChange={(next) => setSearchParams((current) => withRangeParams(current, next))}
      >
        {timeSeries && (
          <Field label="Group by" className="sm:w-56">
            {(field) => (
              <Select
                {...field}
                value={params.groupBy}
                onChange={(event) =>
                  update({ groupBy: event.target.value === 'day' ? null : event.target.value })
                }
              >
                {REPORT_GROUP_BYS.map((groupBy) => (
                  <option key={groupBy} value={groupBy}>
                    {GROUP_BY_LABELS[groupBy]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
      </RangePicker>

      {timeSeries ? (
        <TimeSeriesReportView
          report={params.report as TimeSeriesReport}
          params={{ ...range, groupBy: params.groupBy }}
        />
      ) : (
        <CourseReportView
          report={params.report as CourseReportKind}
          params={{ ...range, sort: params.sort, page: params.page, pageSize: REPORT_PAGE_SIZE }}
          onSort={(sort) => update({ sort: sort === '-enrollments' ? null : sort })}
          hrefForPage={(page) => href({ page: page > 1 ? String(page) : null })}
        />
      )}
    </div>
  );
}
