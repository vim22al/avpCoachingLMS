import type { AdminOverview } from '@avp/shared';
import { formatPaise, formatSignedPaise } from '@avp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { ErrorState } from '../../components/ui/ErrorState';
import { Skeleton } from '../../components/ui/Skeleton';
import { fetchOverview, overviewKeys } from '../../features/admin-overview/api';
import { formatRange, readRange } from '../../features/admin-overview/range';
import { RangePicker } from '../../features/admin-overview/RangePicker';
import { OrderStatusBadge } from '../../features/student/labels';
import { usePageTitle } from '../../hooks/usePageTitle';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/dates';

/** Plain-language names of metrics the API reports as not computed. */
const NOT_COMPUTED_LABELS: Record<string, string> = {
  settlement: 'Settlement (after Razorpay fees and GST) — see the Razorpay dashboard',
};

const count = (value: number) => value.toLocaleString('en-IN');

function Tile({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <li className="flex flex-col gap-1 rounded-xl border border-border bg-surface p-4">
      <span className="text-sm font-medium text-muted">{label}</span>
      <span className="text-2xl font-bold text-ink tabular-nums">{value}</span>
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </li>
  );
}

function TileGroup({ title, children }: { title: string; children: ReactNode }) {
  const id = `kpi-${title.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-semibold text-ink">
        {title}
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{children}</ul>
    </section>
  );
}

function Kpis({ data }: { data: AdminOverview }) {
  const { sales, orders, enrollments, students } = data;
  return (
    <div className="flex flex-col gap-8">
      <TileGroup title="Sales">
        <Tile
          label="Gross sales"
          value={formatPaise(sales.grossSalesPaise)}
          hint={`${count(sales.capturedPayments)} captured payments`}
        />
        <Tile
          label="Refunds"
          value={formatPaise(sales.refundsPaise)}
          hint={`${count(sales.refundsProcessed)} processed`}
        />
        <Tile
          label="Net collected"
          value={formatSignedPaise(sales.netCollectedPaise)}
          hint="Gross sales − refunds, before Razorpay fees"
        />
        <Tile
          label="Discounts given"
          value={formatPaise(sales.discountsGivenPaise)}
          hint="On orders paid in this range"
        />
        <Tile
          label="Order value"
          value={formatPaise(sales.orderValuePaise)}
          hint={`${count(sales.ordersCreated)} orders created, any status`}
        />
        <Tile
          label="Settlement"
          value={<span className="text-base font-semibold text-muted">Not computed</span>}
          hint="Fees and settlements are in the Razorpay dashboard"
        />
      </TileGroup>
      <TileGroup title="Orders">
        <Tile label="Paid orders" value={count(orders.paidOrders)} />
        <Tile label="Free orders" value={count(orders.freeOrders)} hint="100 % coupons" />
        <Tile label="Failed payments" value={count(orders.failedPayments)} />
        <Tile
          label="Checkout conversion"
          value={
            orders.checkoutConversionPercent === null ? '—' : `${orders.checkoutConversionPercent}%`
          }
          hint={
            orders.checkoutConversionPercent === null
              ? 'No paid checkouts started in this range'
              : 'Orders with an amount due that were paid'
          }
        />
      </TileGroup>
      <TileGroup title="Students and enrollments">
        <Tile
          label="New enrollments"
          value={count(enrollments.newEnrollments)}
          hint={`${count(enrollments.bySource.PURCHASE)} bought · ${count(enrollments.bySource.FREE)} free · ${count(enrollments.bySource.MANUAL)} manual`}
        />
        <Tile label="New students" value={count(students.newStudents)} />
        <Tile
          label="Active learners"
          value={count(students.activeLearners)}
          hint="Watched or completed a lesson"
        />
        <Tile
          label="All students"
          value={count(students.totalStudents)}
          hint={`${count(students.suspendedStudents)} suspended (not range-bound)`}
        />
      </TileGroup>
    </div>
  );
}

/** Orders that took money but gave no course access: a to-do list shown above the figures. */
function PaidWithoutEnrollment({ data }: { data: AdminOverview['paidWithoutEnrollment'] }) {
  if (data.count === 0) return null;
  return (
    <Alert
      variant="warning"
      title={`${count(data.count)} paid order${data.count === 1 ? '' : 's'} without course access`}
    >
      <p>
        The student paid, but no enrollment was created from the order (for example a second payment
        for a course they already had). Refund the payment or enroll the student by hand.
      </p>
      <ul className="mt-2 flex flex-col gap-1">
        {data.orders.map((order) => (
          <li key={order.id}>
            <Link
              to={`/admin/orders/${encodeURIComponent(order.id)}`}
              className="font-semibold text-primary hover:underline"
            >
              {order.orderNumber}
            </Link>{' '}
            · {order.user.name} ·{' '}
            <span className="tabular-nums">{formatPaise(order.totalPaise)}</span>
          </li>
        ))}
      </ul>
      {data.count > data.orders.length && (
        <p className="mt-2 text-muted">Showing the newest {data.orders.length}.</p>
      )}
    </Alert>
  );
}

function RecentLists({ data }: { data: AdminOverview }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Recent orders</CardTitle>
          <Link to="/admin/orders" className="text-sm font-semibold text-primary hover:underline">
            All orders
          </Link>
        </CardHeader>
        <CardContent>
          {data.recentOrders.length === 0 ? (
            <p className="text-sm text-muted">No orders yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {data.recentOrders.map((order) => (
                <li key={order.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <Link
                      to={`/admin/orders/${encodeURIComponent(order.id)}`}
                      className="font-semibold text-primary hover:underline"
                    >
                      {order.orderNumber}
                    </Link>
                    <span className="truncate text-muted">
                      {order.user.name} · {formatDateTime(order.createdAt)}
                    </span>
                  </span>
                  <span className="tabular-nums">{formatPaise(order.totalPaise)}</span>
                  <OrderStatusBadge status={order.status} />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Recent sign-ups</CardTitle>
          <Link to="/admin/students" className="text-sm font-semibold text-primary hover:underline">
            All students
          </Link>
        </CardHeader>
        <CardContent>
          {data.recentSignups.length === 0 ? (
            <p className="text-sm text-muted">No students yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {data.recentSignups.map((user) => (
                <li key={user.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <Link
                      to={`/admin/students/${encodeURIComponent(user.id)}`}
                      className="font-semibold text-primary hover:underline"
                    >
                      {user.name}
                    </Link>
                    <span className="truncate text-muted">
                      {user.email} · {formatDateTime(user.createdAt)}
                    </span>
                  </span>
                  {!user.emailVerified && <Badge variant="warning">Unverified</Badge>}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** /admin — KPIs for a date range (PRD §5) and the newest orders and sign-ups. */
export function AdminOverviewPage() {
  usePageTitle('Overview');
  const [searchParams, setSearchParams] = useSearchParams();
  const { preset, range } = readRange(searchParams);

  const overview = useQuery({
    queryKey: overviewKeys.range(range),
    queryFn: () => fetchOverview(range),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold text-ink">Overview</h1>
        <p className="text-sm text-muted">{formatRange(range)} · days in India Standard Time</p>
      </div>

      <RangePicker preset={preset} range={range} onChange={(next) => setSearchParams(next)} />

      {overview.isPending ? (
        <div role="status" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <span className="sr-only">Loading the overview</span>
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="h-24 w-full" />
          ))}
        </div>
      ) : overview.isError ? (
        <ErrorState
          title="We couldn't load the overview"
          message="Check your connection and try again."
          onRetry={() => void overview.refetch()}
        />
      ) : (
        <div
          className={cn('flex flex-col gap-8', overview.isPlaceholderData && 'opacity-60')}
          aria-busy={overview.isPlaceholderData || undefined}
        >
          <PaidWithoutEnrollment data={overview.data.paidWithoutEnrollment} />
          <Kpis data={overview.data} />
          {overview.data.notComputed.length > 0 && (
            <Alert variant="info" title="Not computed">
              <ul className="list-disc pl-5">
                {overview.data.notComputed.map((metric) => (
                  <li key={metric}>{NOT_COMPUTED_LABELS[metric] ?? metric}</li>
                ))}
              </ul>
            </Alert>
          )}
          <RecentLists data={overview.data} />
        </div>
      )}
    </div>
  );
}
