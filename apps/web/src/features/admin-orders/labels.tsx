import type { OrderStatus, PaymentStatus, RefundStatus } from '@avp/shared';
import { Badge } from '../../components/ui/Badge';

type BadgeVariant = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: 'Pending',
  PAID: 'Paid',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  PARTIALLY_REFUNDED: 'Partly refunded',
  REFUNDED: 'Refunded',
};

const PAYMENT: Record<PaymentStatus, { label: string; variant: BadgeVariant }> = {
  PENDING: { label: 'Pending', variant: 'neutral' },
  AUTHORIZED: { label: 'Authorized', variant: 'primary' },
  PAID: { label: 'Captured', variant: 'success' },
  FAILED: { label: 'Failed', variant: 'danger' },
  REFUND_PENDING: { label: 'Refund pending', variant: 'warning' },
  PARTIALLY_REFUNDED: { label: 'Partly refunded', variant: 'warning' },
  REFUNDED: { label: 'Refunded', variant: 'warning' },
};

export const PAYMENT_STATUS_LABELS = Object.fromEntries(
  Object.entries(PAYMENT).map(([status, { label }]) => [status, label]),
) as Record<PaymentStatus, string>;

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  const { label, variant } = PAYMENT[status];
  return <Badge variant={variant}>{label}</Badge>;
}

const REFUND: Record<RefundStatus, { label: string; variant: BadgeVariant }> = {
  PENDING: { label: 'Pending', variant: 'neutral' },
  PROCESSED: { label: 'Processed', variant: 'success' },
  FAILED: { label: 'Failed', variant: 'danger' },
};

export function RefundStatusBadge({ status }: { status: RefundStatus }) {
  const { label, variant } = REFUND[status];
  return <Badge variant={variant}>{label}</Badge>;
}

/** Captured payments with money left to refund. */
export function canRefund(payment: { status: PaymentStatus; refundablePaise: number }): boolean {
  return (
    (payment.status === 'PAID' || payment.status === 'PARTIALLY_REFUNDED') &&
    payment.refundablePaise > 0
  );
}
