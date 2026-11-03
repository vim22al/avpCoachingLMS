import type { AdminOrderListItem, OrderStatus } from '@avp/shared';
import { formatPaise, MAX_PAGE, ORDER_STATUSES } from '@avp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download, Search } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button, ButtonLink, buttonClasses } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input, Select } from '../../components/ui/Input';
import { Pagination } from '../../components/ui/Pagination';
import { Table, type TableColumn } from '../../components/ui/Table';
import {
  fetchAdminOrders,
  ordersCsvUrl,
  type AdminOrderFilters,
} from '../../features/admin-orders/api';
import { dayEndIso, dayStartIso, readDay } from '../../features/admin-orders/date-filters';
import { ORDER_STATUS_LABELS } from '../../features/admin-orders/labels';
import { OrdersNav } from '../../features/admin-orders/OrdersNav';
import { adminOrderKeys } from '../../features/admin-orders/query-keys';
import { OrderStatusBadge } from '../../features/student/labels';
import { usePageTitle } from '../../hooks/usePageTitle';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/dates';

export const ADMIN_ORDER_PAGE_SIZE = 20;

function isStatus(value: string | null): value is OrderStatus {
  return (ORDER_STATUSES as readonly (string | null)[]).includes(value);
}

/** Reads the filters from the URL, ignoring anything malformed. */
function readParams(searchParams: URLSearchParams) {
  const status = searchParams.get('status');
  const page = Number(searchParams.get('page'));
  return {
    q: searchParams.get('q')?.trim().slice(0, 100) ?? '',
    status: isStatus(status) ? status : undefined,
    from: readDay(searchParams.get('from')),
    to: readDay(searchParams.get('to')),
    page: Number.isInteger(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1,
  };
}

const columns: TableColumn<AdminOrderListItem>[] = [
  {
    key: 'orderNumber',
    header: 'Order',
    render: (row) => (
      <Link
        to={`/admin/orders/${encodeURIComponent(row.id)}`}
        className="font-semibold text-primary"
      >
        {row.orderNumber}
      </Link>
    ),
  },
  {
    key: 'user',
    header: 'Student',
    render: (row) => (
      <span className="flex flex-col">
        <span>{row.user.name}</span>
        <span className="text-xs break-all text-muted">{row.user.email}</span>
      </span>
    ),
  },
  { key: 'courses', header: 'Course', render: (row) => row.courseTitles.join(', ') },
  {
    key: 'totalPaise',
    header: 'Total',
    render: (row) => (
      <span className="tabular-nums">
        {formatPaise(row.totalPaise)}
        {row.couponCode && (
          <span className="block text-xs text-muted">Coupon {row.couponCode}</span>
        )}
      </span>
    ),
  },
  { key: 'status', header: 'Status', render: (row) => <OrderStatusBadge status={row.status} /> },
  {
    key: 'createdAt',
    header: 'Created',
    hideOnMobile: true,
    render: (row) => formatDateTime(row.createdAt),
  },
];

/** /admin/orders — every order, with filters kept in the URL and a CSV export of them. */
export function AdminOrdersPage() {
  usePageTitle('Orders');
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  const filters: AdminOrderFilters = {
    q: params.q || undefined,
    status: params.status,
    from: params.from ? dayStartIso(params.from) : undefined,
    to: params.to ? dayEndIso(params.to) : undefined,
  };
  const filtered = Object.values(filters).some((value) => value !== undefined);
  const listParams = { ...filters, page: params.page, pageSize: ADMIN_ORDER_PAGE_SIZE };

  const orders = useQuery({
    queryKey: adminOrderKeys.orderList(listParams),
    queryFn: () => fetchAdminOrders(listParams),
    placeholderData: keepPreviousData,
  });
  const pastLastPage = orders.data?.data.length === 0 && orders.data.meta.total > 0;

  const update = (changes: Partial<Record<'q' | 'status' | 'from' | 'to', string>>) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      next.delete('page');
      return next;
    });
  };

  const hrefForPage = (page: number) => {
    const next = new URLSearchParams(searchParams);
    if (page > 1) next.set('page', String(page));
    else next.delete('page');
    const text = next.toString();
    return text ? `/admin/orders?${text}` : '/admin/orders';
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-ink">Orders</h1>
        <a href={ordersCsvUrl(filters)} download className={buttonClasses('secondary')}>
          <Download aria-hidden="true" className="size-4" />
          Export CSV
        </a>
      </div>
      <OrdersNav />

      <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 lg:flex-row lg:items-end">
        <SearchForm key={params.q} initial={params.q} onSearch={(q) => update({ q })} />
        <Field label="Status" className="lg:w-44">
          {(field) => (
            <Select
              {...field}
              value={params.status ?? ''}
              onChange={(event) => update({ status: event.target.value })}
            >
              <option value="">All statuses</option>
              {ORDER_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {ORDER_STATUS_LABELS[status]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-4 lg:w-80">
          <Field label="From">
            {(field) => (
              <Input
                {...field}
                type="date"
                value={params.from ?? ''}
                max={params.to}
                onChange={(event) => update({ from: event.target.value })}
              />
            )}
          </Field>
          <Field label="To">
            {(field) => (
              <Input
                {...field}
                type="date"
                value={params.to ?? ''}
                min={params.from}
                onChange={(event) => update({ to: event.target.value })}
              />
            )}
          </Field>
        </div>
      </div>

      {orders.isError ? (
        <ErrorState
          title="We couldn't load the orders"
          message="Check your connection and try again."
          onRetry={() => void orders.refetch()}
        />
      ) : (
        <div
          className={cn('flex flex-col gap-6', orders.isPlaceholderData && 'opacity-60')}
          aria-busy={orders.isPlaceholderData || undefined}
        >
          <Table
            caption="Orders"
            columns={columns}
            rows={orders.data?.data ?? []}
            getRowKey={(row) => row.id}
            loading={orders.isPending}
            emptyTitle={
              pastLastPage
                ? 'This page is empty'
                : filtered
                  ? 'No orders match these filters'
                  : 'No orders yet'
            }
            emptyDescription={
              pastLastPage
                ? 'The orders are on earlier pages.'
                : filtered
                  ? 'Try a different search, status or dates.'
                  : 'Orders appear here as soon as students check out.'
            }
            emptyAction={
              pastLastPage && orders.data ? (
                <ButtonLink to={hrefForPage(orders.data.meta.totalPages)} variant="secondary">
                  Go to the last page
                </ButtonLink>
              ) : filtered ? (
                <ButtonLink to="/admin/orders" variant="secondary">
                  Clear filters
                </ButtonLink>
              ) : undefined
            }
          />
          {orders.data && (
            <Pagination
              label="Order list pages"
              page={orders.data.meta.page}
              totalPages={orders.data.meta.totalPages}
              hrefForPage={hrefForPage}
            />
          )}
        </div>
      )}
    </div>
  );
}

function SearchForm({ initial, onSearch }: { initial: string; onSearch: (q: string) => void }) {
  const [value, setValue] = useState(initial);
  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSearch(value.trim());
  };
  return (
    <form role="search" onSubmit={onSubmit} className="flex flex-1 items-end gap-2">
      <Field label="Order number, email or Razorpay id" className="flex-1">
        {(field) => (
          <Input
            {...field}
            type="search"
            maxLength={100}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </Field>
      <Button type="submit" variant="secondary" aria-label="Search">
        <Search aria-hidden="true" className="size-5" />
      </Button>
    </form>
  );
}
