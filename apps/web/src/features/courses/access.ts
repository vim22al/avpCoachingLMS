import type { PublicCourseDetail } from '@avp/shared';
import { formatDateTime } from '../../lib/dates';
import { pluralize } from '../../lib/duration';

/** How long a student keeps access, in words ("Lifetime access", "365 days of access …"). */
export function accessDescription(
  course: Pick<PublicCourseDetail, 'accessPolicy' | 'accessDays' | 'accessEndsAt'>,
): string {
  switch (course.accessPolicy) {
    case 'DAYS_AFTER_ENROLLMENT':
      return course.accessDays
        ? `${pluralize(course.accessDays, 'day')} of access after enrolling`
        : 'Limited-time access';
    case 'FIXED_DATE':
      return course.accessEndsAt
        ? `Access until ${formatDateTime(course.accessEndsAt)}`
        : 'Limited-time access';
    default:
      return 'Lifetime access';
  }
}
