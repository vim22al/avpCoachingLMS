import type { MyOrder } from '@avp/shared';
import { formatPaise } from '@avp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Receipt } from 'lucide-react';
import { Fragment } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ButtonLink } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/ErrorState';
import { Pagination } from '../../components/ui/Pagination';
import { Table, type TableColumn } from '../../components/ui/Table';
import { orderStatusPath } from '../../features/checkout/paths';
import { coursePagePath } from '../../features/learning/paths';
import { fetchMyOrders } from '../../features/student/api';
import { OrderStatusBadge } from '../../features/student/labels';
import { studentKeys } from '../../features/student/query-keys';
import { usePageTitle } from '../../hooks/usePageTitle';
import { formatDateTime } from '../../lib/dates';

function pageFrom(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page > 1 ? page : 1;
}

const columns: TableColumn<MyOrder>[] = [
  {
    key: 'orderNumber',
    header: 'Order',
    render: (row) => (
      <Link to={orderStatusPath(row.id)} className="font-medium text-primary">
        {row.orderNumber}
      </Link>
    ),
  },
  {
    key: 'items',
    header: 'Courses',
    // Each title links to its course page when the API sends the course's current slug.
    render: (row) =>
      row.items.map((item, index) => (
        <Fragment key={item.courseId}>
          {index > 0 && ', '}
          {item.courseSlug ? (
            <Link to={coursePagePath(item.courseSlug)} className="text-primary hover:underline">
              {item.courseTitle}
            </Link>
          ) : (
            item.courseTitle
          )}
        </Fragment>
      )),
  },
  {
    key: 'createdAt',
    header: 'Date',
    render: (row) => formatDateTime(row.paidAt ?? row.createdAt),
  },
  {
    key: 'totalPaise',
    header: 'Total',
    render: (row) => (
      <span className="tabular-nums">
        {formatPaise(row.totalPaise)}
        {row.discountPaise > 0 && (
          <span className="block text-xs text-muted">Saved {formatPaise(row.discountPaise)}</span>
        )}
      </span>
    ),
  },
  { key: 'status', header: 'Status', render: (row) => <OrderStatusBadge status={row.status} /> },
];

/** /dashboard/purchases — the student's orders (GET /me/orders), each linking to its status page. */
export function PurchasesPage() {
  usePageTitle('Purchases');
  const [searchParams] = useSearchParams();
  const page = pageFrom(searchParams.get('page'));
  const orders = useQuery({
    queryKey: studentKeys.orders(page),
    queryFn: () => fetchMyOrders(page),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-ink">Purchases</h1>
      {orders.isError ? (
        <ErrorState
          title="We couldn't load your purchases"
          message="Check your connection and try again."
          onRetry={() => void orders.refetch()}
        />
      ) : (
        <>
          <Table
            caption="Purchase history"
            columns={columns}
            rows={orders.data?.data ?? []}
            getRowKey={(row) => row.id}
            loading={orders.isPending}
            emptyTitle="No purchases yet"
            emptyDescription="Courses you buy will be listed here with their receipts."
            emptyAction={
              <ButtonLink to="/courses">
                <Receipt aria-hidden="true" className="size-4" />
                Browse courses
              </ButtonLink>
            }
          />
          {orders.data && (
            <Pagination
              page={orders.data.meta.page}
              totalPages={orders.data.meta.totalPages}
              hrefForPage={(target) =>
                target > 1 ? `/dashboard/purchases?page=${target}` : '/dashboard/purchases'
              }
              label="Purchase pages"
            />
          )}
        </>
      )}
    </div>
  );
}
