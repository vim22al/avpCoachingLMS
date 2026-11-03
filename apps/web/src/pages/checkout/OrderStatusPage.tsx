import type { CheckoutOrder } from '@avp/shared';
import { courseSlugSchema, formatPaise } from '@avp/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, CircleX, Clock, PlayCircle, Receipt } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { ButtonLink } from '../../components/ui/Button';
import { Card, CardContent } from '../../components/ui/Card';
import { Container } from '../../components/ui/Container';
import { ErrorState } from '../../components/ui/ErrorState';
import { Skeleton } from '../../components/ui/Skeleton';
import { RequireAuth } from '../../features/auth/guards';
import { fetchCheckoutOrder } from '../../features/checkout/api';
import { checkoutPath } from '../../features/checkout/paths';
import { checkoutKeys } from '../../features/checkout/query-keys';
import { learnCoursePath } from '../../features/learning/paths';
import { learnKeys } from '../../features/learning/query-keys';
import { OrderStatusBadge } from '../../features/student/labels';
import { studentKeys } from '../../features/student/query-keys';
import { usePageTitle } from '../../hooks/usePageTitle';
import { isApiError } from '../../lib/api-client';
import { formatDateTime } from '../../lib/dates';

/** How often a PENDING order is re-read while the payment is being confirmed. */
export const ORDER_POLL_INTERVAL_MS = 1500;
/** After this, stop polling and say the payment is still being confirmed. */
export const ORDER_POLL_TIMEOUT_MS = 60_000;

function OrderSummary({ order }: { order: CheckoutOrder }) {
  return (
    <dl className="flex flex-col gap-2 text-sm">
      <div className="flex justify-between gap-4">
        <dt className="text-muted">Order</dt>
        <dd className="font-medium text-ink">{order.orderNumber}</dd>
      </div>
      {order.courseTitle && (
        <div className="flex justify-between gap-4">
          <dt className="text-muted">Course</dt>
          <dd className="text-right text-ink">{order.courseTitle}</dd>
        </div>
      )}
      {order.discountPaise > 0 && (
        <div className="flex justify-between gap-4">
          <dt className="text-muted">Discount{order.couponCode ? ` (${order.couponCode})` : ''}</dt>
          <dd className="text-success tabular-nums">−{formatPaise(order.discountPaise)}</dd>
        </div>
      )}
      <div className="flex justify-between gap-4">
        <dt className="text-muted">Amount</dt>
        <dd className="font-semibold text-ink tabular-nums">{formatPaise(order.totalPaise)}</dd>
      </div>
      <div className="flex justify-between gap-4">
        <dt className="text-muted">Date</dt>
        <dd className="text-ink">{formatDateTime(order.paidAt ?? order.createdAt)}</dd>
      </div>
      <div className="flex justify-between gap-4">
        <dt className="text-muted">Status</dt>
        <dd>
          <OrderStatusBadge status={order.status} />
        </dd>
      </div>
    </dl>
  );
}

function StatusCard({
  icon,
  title,
  children,
  order,
  actions,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  order: CheckoutOrder;
  actions: ReactNode;
}) {
  usePageTitle(title);
  return (
    <Card>
      <CardContent className="flex flex-col gap-6">
        <div className="flex flex-col items-center gap-3 text-center">
          {icon}
          <h1 className="text-2xl font-bold text-ink">{title}</h1>
          <div className="text-sm text-muted">{children}</div>
        </div>
        <OrderSummary order={order} />
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">{actions}</div>
      </CardContent>
    </Card>
  );
}

const purchasesLink = (
  <ButtonLink to="/dashboard/purchases" variant="secondary">
    <Receipt aria-hidden="true" className="size-4" />
    View purchases
  </ButtonLink>
);

function OrderView({
  order,
  timedOut,
  retryPath,
}: {
  order: CheckoutOrder;
  timedOut: boolean;
  retryPath: string | null;
}) {
  if (order.status === 'PAID') {
    return (
      <StatusCard
        order={order}
        title="Payment successful"
        icon={<CircleCheck aria-hidden="true" className="size-12 text-success" />}
        actions={
          <>
            {order.courseId && order.enrolled && (
              <ButtonLink to={learnCoursePath(order.courseId)} size="lg">
                <PlayCircle aria-hidden="true" className="size-5" />
                Start learning
              </ButtonLink>
            )}
            {purchasesLink}
          </>
        }
      >
        {order.enrolled
          ? "You're enrolled. A receipt has been sent to your email."
          : 'Your payment is confirmed. Your course access is being set up.'}
      </StatusCard>
    );
  }

  if (order.status === 'PENDING') {
    return (
      <StatusCard
        order={order}
        title={timedOut ? "We're confirming your payment" : 'Confirming your payment…'}
        icon={<Clock aria-hidden="true" className="size-12 text-primary" />}
        actions={purchasesLink}
      >
        <p role="status">
          {timedOut
            ? "This is taking longer than usual. If money was taken, we'll confirm the payment (or return it) automatically — check your purchases in a few minutes."
            : 'Please wait a moment and keep this page open.'}
        </p>
      </StatusCard>
    );
  }

  if (order.status === 'FAILED' || order.status === 'CANCELLED') {
    return (
      <StatusCard
        order={order}
        title={order.status === 'FAILED' ? 'Payment failed' : 'Order cancelled'}
        icon={<CircleX aria-hidden="true" className="size-12 text-danger" />}
        actions={
          <>
            {retryPath && (
              <ButtonLink to={retryPath} size="lg">
                Try again
              </ButtonLink>
            )}
            {purchasesLink}
          </>
        }
      >
        {order.lastPaymentError ??
          'The payment did not go through. If money was taken, it will be returned automatically.'}
      </StatusCard>
    );
  }

  return (
    <StatusCard
      order={order}
      title={order.status === 'REFUNDED' ? 'Order refunded' : 'Order partly refunded'}
      icon={<Receipt aria-hidden="true" className="size-12 text-warning" />}
      actions={purchasesLink}
    >
      Refunds reach your account in 5–7 working days.
    </StatusCard>
  );
}

function OrderStatus({ orderId }: { orderId: string }) {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  // Older links carried the slug as `?course=`; the order now brings its own `courseSlug`.
  const slugParam = searchParams.get('course');
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), ORDER_POLL_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);

  // The page grants nothing: it only shows what the server says (ARCHITECTURE.md §6.1, step 8).
  const order = useQuery({
    queryKey: checkoutKeys.order(orderId),
    queryFn: () => fetchCheckoutOrder(orderId),
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data?.status === 'PENDING' && !timedOut ? ORDER_POLL_INTERVAL_MS : false,
  });

  const paid = order.data?.status === 'PAID';
  const courseId = order.data?.courseId;
  useEffect(() => {
    if (!paid) return;
    // The dashboard, purchases and the course page's button are now out of date.
    void queryClient.invalidateQueries({ queryKey: studentKeys.all });
    if (courseId) void queryClient.invalidateQueries({ queryKey: learnKeys.access(courseId) });
  }, [paid, courseId, queryClient]);

  if (order.isPending) {
    return (
      <div role="status" className="flex flex-col gap-4">
        <span className="sr-only">Loading your order</span>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (order.isError) {
    return (
      <ErrorState
        title={
          isApiError(order.error, 'NOT_FOUND') ? 'Order not found' : "We couldn't load your order"
        }
        message={
          isApiError(order.error, 'NOT_FOUND')
            ? 'Check your purchases for your orders.'
            : 'Check your connection and try again.'
        }
        onRetry={isApiError(order.error, 'NOT_FOUND') ? undefined : () => void order.refetch()}
      />
    );
  }
  const slug = order.data.courseSlug ?? slugParam;
  const retryPath = slug && courseSlugSchema.safeParse(slug).success ? checkoutPath(slug) : null;
  return <OrderView order={order.data} timedOut={timedOut} retryPath={retryPath} />;
}

/** /checkout/orders/:orderId — the payment success / failure page for one order. */
export function OrderStatusPage() {
  const { orderId = '' } = useParams();
  return (
    <RequireAuth>
      <Container className="py-8 sm:py-12">
        <div className="mx-auto max-w-xl">
          <OrderStatus key={orderId} orderId={orderId} />
        </div>
      </Container>
    </RequireAuth>
  );
}
