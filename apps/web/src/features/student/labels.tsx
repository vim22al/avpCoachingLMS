import type { EnrollmentStatus, OrderStatus, TicketStatus } from '@avp/shared';
import { SUPPORT_TICKET_CATEGORIES, type SupportTicketCategory } from '@avp/shared';
import { Badge } from '../../components/ui/Badge';

type BadgeVariant = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

const ENROLLMENT: Record<EnrollmentStatus, { label: string; variant: BadgeVariant }> = {
  ACTIVE: { label: 'Active', variant: 'success' },
  EXPIRED: { label: 'Expired', variant: 'warning' },
  REVOKED: { label: 'Access removed', variant: 'danger' },
};

export function EnrollmentStatusBadge({ status }: { status: EnrollmentStatus }) {
  const { label, variant } = ENROLLMENT[status];
  return <Badge variant={variant}>{label}</Badge>;
}

const ORDER: Record<OrderStatus, { label: string; variant: BadgeVariant }> = {
  PENDING: { label: 'Pending', variant: 'neutral' },
  PAID: { label: 'Paid', variant: 'success' },
  FAILED: { label: 'Failed', variant: 'danger' },
  CANCELLED: { label: 'Cancelled', variant: 'neutral' },
  PARTIALLY_REFUNDED: { label: 'Partly refunded', variant: 'warning' },
  REFUNDED: { label: 'Refunded', variant: 'warning' },
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const { label, variant } = ORDER[status];
  return <Badge variant={variant}>{label}</Badge>;
}

const TICKET: Record<TicketStatus, { label: string; variant: BadgeVariant }> = {
  OPEN: { label: 'Open', variant: 'primary' },
  IN_PROGRESS: { label: 'In progress', variant: 'warning' },
  RESOLVED: { label: 'Resolved', variant: 'success' },
  CLOSED: { label: 'Closed', variant: 'neutral' },
};

export function TicketStatusBadge({ status }: { status: TicketStatus }) {
  const { label, variant } = TICKET[status];
  return <Badge variant={variant}>{label}</Badge>;
}

export const TICKET_CATEGORY_LABELS: Record<SupportTicketCategory, string> = {
  GENERAL: 'General question',
  ACCESS: 'Course access',
  PAYMENT: 'Payment or refund',
  TECHNICAL: 'Technical problem',
  OTHER: 'Something else',
};

export function ticketCategoryLabel(category: string): string {
  return (SUPPORT_TICKET_CATEGORIES as readonly string[]).includes(category)
    ? TICKET_CATEGORY_LABELS[category as SupportTicketCategory]
    : category;
}
