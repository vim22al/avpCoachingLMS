import type { AdminPayment, PaymentStatus } from '@avp/shared';
import { formatPaise, MAX_PAGE, PAYMENT_STATUSES } from '@avp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button, ButtonLink } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input, Select } from '../../components/ui/Input';
import { Pagination } from '../../components/ui/Pagination';
import { Table, type TableColumn } from '../../components/ui/Table';
import { fetchAdminPayments } from '../../features/admin-orders/api';
import { PAYMENT_STATUS_LABELS, PaymentStatusBadge } from '../../features/admin-orders/labels';
import { PaymentActions } from '../../features/admin-orders/PaymentActions';
import { OrdersNav } from '../../features/admin-orders/OrdersNav';
import { adminOrderKeys } from '../../features/admin-orders/query-keys';
import { RefundDialog } from '../../features/admin-orders/RefundDialog';
import { useSyncPayment } from '../../features/admin-orders/useSyncPayment';
import { usePageTitle } from '../../hooks/usePageTitle';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/dates';

export const ADMIN_PAYMENT_PAGE_SIZE = 20;

function isStatus(value: string | null): value is PaymentStatus {
  return (PAYMENT_STATUSES as readonly (string | null)[]).includes(value);
}

function readParams(searchParams: URLSearchParams) {
  const status = searchParams.get('status');
  const page = Number(searchParams.get('page'));
  return {
    q: searchParams.get('q')?.trim().slice(0, 100) ?? '',
    status: isStatus(status) ? status : undefined,
    page: Number.isInteger(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1,
  };
}

/** /admin/payments — every payment attempt (e.g. filter by Failed), with sync and refund. */
export function AdminPaymentsPage() {
  usePageTitle('Payments');
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  const filtered = params.q !== '' || params.status !== undefined;
  const [refunding, setRefunding] = useState<AdminPayment | null>(null);
  const sync = useSyncPayment();

  const listParams = {
    q: params.q || undefined,
    status: params.status,
    page: params.page,
    pageSize: ADMIN_PAYMENT_PAGE_SIZE,
  };
  const payments = useQuery({
    queryKey: adminOrderKeys.paymentList(listParams),
    queryFn: () => fetchAdminPayments(listParams),
    placeholderData: keepPreviousData,
  });

  const update = (changes: Partial<Record<'q' | 'status', string>>) => {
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
    return text ? `/admin/payments?${text}` : '/admin/payments';
  };

  const columns: TableColumn<AdminPayment>[] = [
    {
      key: 'gatewayPaymentId',
      header: 'Payment',
      render: (row) => (
        <span className="flex flex-col">
          <span className="font-mono text-xs break-all">{row.gatewayPaymentId}</span>
          <Link
            to={`/admin/orders/${encodeURIComponent(row.orderId)}`}
            className="text-sm font-semibold text-primary"
          >
            {row.orderNumber}
          </Link>
        </span>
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
    {
      key: 'amountPaise',
      header: 'Amount',
      render: (row) => (
        <span className="tabular-nums">
          {formatPaise(row.amountPaise)}
          {row.amountRefundedPaise > 0 && (
            <span className="block text-xs text-muted">
              Refunded {formatPaise(row.amountRefundedPaise)}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <span className="flex flex-col items-end gap-1 md:items-start">
          <PaymentStatusBadge status={row.status} />
          {row.status === 'FAILED' && row.errorDescription && (
            <span className="text-xs text-danger">{row.errorDescription}</span>
          )}
        </span>
      ),
    },
    {
      key: 'method',
      header: 'Method',
      hideOnMobile: true,
      render: (row) => row.method ?? '—',
    },
    {
      key: 'createdAt',
      header: 'Created',
      hideOnMobile: true,
      render: (row) => formatDateTime(row.createdAt),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => (
        <PaymentActions
          payment={row}
          syncing={sync.isPending && sync.variables === row.id}
          onSync={() => sync.mutate(row.id)}
          onRefund={() => setRefunding(row)}
        />
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-ink">Payments</h1>
      <OrdersNav />

      <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 md:flex-row md:items-end">
        <SearchForm key={params.q} initial={params.q} onSearch={(q) => update({ q })} />
        <Field label="Status" className="md:w-48">
          {(field) => (
            <Select
              {...field}
              value={params.status ?? ''}
              onChange={(event) => update({ status: event.target.value })}
            >
              <option value="">All statuses</option>
              {PAYMENT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {PAYMENT_STATUS_LABELS[status]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      {payments.isError ? (
        <ErrorState
          title="We couldn't load the payments"
          message="Check your connection and try again."
          onRetry={() => void payments.refetch()}
        />
      ) : (
        <div
          className={cn('flex flex-col gap-6', payments.isPlaceholderData && 'opacity-60')}
          aria-busy={payments.isPlaceholderData || undefined}
        >
          <Table
            caption="Payments"
            columns={columns}
            rows={payments.data?.data ?? []}
            getRowKey={(row) => row.id}
            loading={payments.isPending}
            emptyTitle={filtered ? 'No payments match these filters' : 'No payments yet'}
            emptyDescription={
              filtered
                ? 'Try a different search or status.'
                : 'Each payment attempt made in Razorpay Checkout is listed here.'
            }
            emptyAction={
              filtered ? (
                <ButtonLink to="/admin/payments" variant="secondary">
                  Clear filters
                </ButtonLink>
              ) : undefined
            }
          />
          {payments.data && (
            <Pagination
              label="Payment list pages"
              page={payments.data.meta.page}
              totalPages={payments.data.meta.totalPages}
              hrefForPage={hrefForPage}
            />
          )}
        </div>
      )}

      {refunding && <RefundDialog payment={refunding} onClose={() => setRefunding(null)} />}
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
