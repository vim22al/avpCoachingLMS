import type { AccessPolicy, CourseStatus, CourseVisibility } from '@avp/shared';
import { Badge } from '../../components/ui/Badge';

export const STATUS_LABELS: Record<CourseStatus, string> = {
  DRAFT: 'Draft',
  PUBLISHED: 'Published',
  ARCHIVED: 'Archived',
};

export const VISIBILITY_LABELS: Record<CourseVisibility, string> = {
  PUBLIC: 'Public',
  UNLISTED: 'Unlisted',
};

export const VISIBILITY_HINTS: Record<CourseVisibility, string> = {
  PUBLIC: 'Listed in the course catalogue once published.',
  UNLISTED: 'Only people with the link can find it once published.',
};

export const ACCESS_POLICY_LABELS: Record<AccessPolicy, string> = {
  LIFETIME: 'Lifetime access',
  DAYS_AFTER_ENROLLMENT: 'A number of days after enrolling',
  FIXED_DATE: 'Until a fixed date',
};

const STATUS_VARIANTS = {
  DRAFT: 'neutral',
  PUBLISHED: 'success',
  ARCHIVED: 'warning',
} as const;

export function StatusBadge({ status }: { status: CourseStatus }) {
  return <Badge variant={STATUS_VARIANTS[status]}>{STATUS_LABELS[status]}</Badge>;
}

/** Messages for the publish rule ids the server sends as `details[].path`. */
export function IssueList({
  issues,
}: {
  issues: ReadonlyArray<{ path: string; message: string }>;
}) {
  return (
    <ul className="mt-1 list-disc pl-5">
      {issues.map((issue) => (
        <li key={`${issue.path}:${issue.message}`}>{issue.message}</li>
      ))}
    </ul>
  );
}
