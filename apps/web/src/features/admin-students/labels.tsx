import type { EnrollmentSource, UserStatus } from '@avp/shared';
import { Badge } from '../../components/ui/Badge';

export function StudentStatusBadge({ status }: { status: UserStatus }) {
  return status === 'ACTIVE' ? (
    <Badge variant="success">Active</Badge>
  ) : (
    <Badge variant="danger">Suspended</Badge>
  );
}

export const ENROLLMENT_SOURCE_LABELS: Record<EnrollmentSource, string> = {
  PURCHASE: 'Bought',
  FREE: 'Free',
  MANUAL: 'Added by admin',
};
