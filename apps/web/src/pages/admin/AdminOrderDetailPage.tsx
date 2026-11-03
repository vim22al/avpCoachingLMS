import type { AdminOrderDetail, AdminPayment } from '@avp/shared';
import { formatPaise } from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { Badge } from '../../components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Skeleton } from '../../components/ui/Skeleton';
import { fetchAdminOrder } from '../../features/admin-orders/api';
import { PaymentStatusBadge, RefundStatusBadge } from '../../features/admin-orders/labels';
import { PaymentActions } from '../../features/admin-orders/PaymentActions';
import { adminOrderKeys } from '../../features/admin-orders/query-keys';
import { RefundDialog } from '../../features/admin-orders/RefundDialog';
import { useSyncPayment } from '../../features/admin-orders/useSyncPayment';
import { OrderStatusBadge } from '../../features/student/labels';
import { usePageTitle } from '../../hooks/usePageTitle';
import { isApiError } from '../../lib/api-client';
import { formatDateTime } from '../../lib/dates';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-ink sm:text-right">{children}</dd>
    </div>
  );
}

function PaymentCard({
  payment,
  syncing,
  onSync,
  onRefund,
}: {
  payment: AdminOrderDetail['payments'][number];
  syncing: boolean;
  onSync: () => void;
  onRefund: () => void;
}) {
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-sm break-all">{payment.gatewayPaymentId}</span>
        <PaymentStatusBadge status={payment.status} />
      </div>
      <dl className="flex flex-col gap-2 text-sm">
        <Row label="Amount">{formatPaise(payment.amountPaise)}</Row>
        {payment.amountRefundedPaise > 0 && (
          <Row label="Refunded">{formatPaise(payment.amountRefundedPaise)}</Row>
        )}
        <Row label="Refundable">{formatPaise(payment.refundablePaise)}</Row>
        {payment.method && <Row label="Method">{payment.method}</Row>}
        {payment.errorDescription && (
          <Row label="Error">
            <span className="text-danger">
              {payment.errorCode ? `${payment.errorCode}: ` : ''}
              {payment.errorDescription}
            </span>
          </Row>
        )}
        <Row label="Signature verified">
          {payment.signatureVerifiedAt ? formatDateTime(payment.signatureVerifiedAt) : 'No'}
        </Row>
        <Row label="Webhook confirmed">
          {payment.webhookConfirmedAt ? formatDateTime(payment.webhookConfirmedAt) : 'No'}
        </Row>
        <Row label="Created">{formatDateTime(payment.createdAt)}</Row>
      </dl>
      {payment.refunds.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-ink">Refunds</h3>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {payment.refunds.map((refund) => (
              <li key={refund.id} className="flex flex-col gap-1 p-3 text-sm">
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold tabular-nums">
                    {formatPaise(refund.amountPaise)}
                  </span>
                  <RefundStatusBadge status={refund.status} />
                </span>
                <span className="text-ink">{refund.reason}</span>
                <span className="text-xs text-muted">
                  By {refund.requestedBy.name} · {formatDateTime(refund.createdAt)} ·{' '}
                  {refund.revokeEnrollment ? 'access removed' : 'access kept'}
                  {refund.gatewayRefundId ? ` · ${refund.gatewayRefundId}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <PaymentActions payment={payment} syncing={syncing} onSync={onSync} onRefund={onRefund} />
    </li>
  );
}

function OrderView({ order }: { order: AdminOrderDetail }) {
  usePageTitle(`Order ${order.orderNumber}`);
  const sync = useSyncPayment();
  const [refunding, setRefunding] = useState<AdminPayment | null>(null);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold break-all text-ink">{order.orderNumber}</h1>
        <OrderStatusBadge status={order.status} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="flex flex-col gap-2 text-sm">
              <Row label="Student">
                {order.user.name} <span className="block text-muted">{order.user.email}</span>
              </Row>
              <Row label="Subtotal">{formatPaise(order.subtotalPaise)}</Row>
              <Row label="Discount">{formatPaise(order.discountPaise)}</Row>
              <Row label="Total">
                <strong>{formatPaise(order.totalPaise)}</strong>
              </Row>
              <Row label="Coupon">
                {order.redemption ? (
                  <>
                    {order.redemption.code} (−{formatPaise(order.redemption.discountPaise)}){' '}
                    <Badge>{order.redemption.status.toLowerCase()}</Badge>
                  </>
                ) : (
                  (order.couponCode ?? 'None')
                )}
              </Row>
              <Row label="Razorpay order">{order.gatewayOrderId ?? '—'}</Row>
              <Row label="Created">{formatDateTime(order.createdAt)}</Row>
              <Row label="Paid">{order.paidAt ? formatDateTime(order.paidAt) : '—'}</Row>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Items</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <ul className="flex flex-col gap-3">
              {order.items.map((item) => (
                <li key={item.courseId} className="flex flex-col gap-1 text-sm">
                  <Link
                    to={`/admin/courses/${encodeURIComponent(item.courseId)}`}
                    className="font-semibold text-primary"
                  >
                    {item.courseTitle}
                  </Link>
                  <span className="text-muted tabular-nums">
                    {formatPaise(item.unitPricePaise)}
                    {item.discountPaise > 0 && ` − ${formatPaise(item.discountPaise)}`} ={' '}
                    {formatPaise(item.finalPricePaise)}
                  </span>
                </li>
              ))}
            </ul>
            <div>
              <h3 className="text-sm font-semibold text-ink">Enrollments</h3>
              {order.enrollments.length === 0 ? (
                <p className="text-sm text-muted">None from this order.</p>
              ) : (
                <ul className="mt-1 flex flex-col gap-1 text-sm">
                  {order.enrollments.map((enrollment) => (
                    <li key={enrollment.id}>
                      {enrollment.status.toLowerCase()} since{' '}
                      {formatDateTime(enrollment.enrolledAt)}
                      {enrollment.revokedAt && ` · revoked ${formatDateTime(enrollment.revokedAt)}`}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <section aria-labelledby="payments-heading" className="flex flex-col gap-3">
        <h2 id="payments-heading" className="text-lg font-semibold text-ink">
          Payments
        </h2>
        {order.payments.length === 0 ? (
          <p className="text-sm text-muted">No payment attempts for this order.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {order.payments.map((payment) => (
              <PaymentCard
                key={payment.id}
                payment={payment}
                syncing={sync.isPending && sync.variables === payment.id}
                onSync={() => sync.mutate(payment.id)}
                onRefund={() => setRefunding(payment)}
              />
            ))}
          </ul>
        )}
      </section>

      {refunding && <RefundDialog payment={refunding} onClose={() => setRefunding(null)} />}
    </div>
  );
}

/** /admin/orders/:orderId — items, payments, refunds and the coupon of one order. */
export function AdminOrderDetailPage() {
  const { orderId = '' } = useParams();
  const order = useQuery({
    queryKey: adminOrderKeys.order(orderId),
    queryFn: () => fetchAdminOrder(orderId),
  });

  return (
    <div className="flex flex-col gap-4">
      <Link to="/admin/orders" className="inline-flex items-center gap-1 text-sm text-muted">
        <ChevronLeft aria-hidden="true" className="size-4" />
        All orders
      </Link>
      {order.isPending ? (
        <div role="status" className="flex flex-col gap-4">
          <span className="sr-only">Loading the order</span>
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : order.isError ? (
        isApiError(order.error, 'NOT_FOUND') ? (
          <EmptyState title="Order not found" description="It may have been mistyped." />
        ) : (
          <ErrorState
            title="We couldn't load the order"
            message="Check your connection and try again."
            onRetry={() => void order.refetch()}
          />
        )
      ) : (
        <OrderView order={order.data} />
      )}
    </div>
  );
}
