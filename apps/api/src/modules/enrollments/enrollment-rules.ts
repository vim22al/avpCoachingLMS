import type { AccessPolicy, EnrollmentStatus } from '@avp/shared';

// Pure enrollment rules (docs/PRD.md §4.9), kept free of I/O so they are unit-tested directly.

const DAY_MS = 86_400_000;

export interface CourseAccessPolicy {
  accessPolicy: AccessPolicy;
  accessDays: number | null;
  accessEndsAt: Date | null;
}

export class AccessPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccessPolicyError';
  }
}

/**
 * When an enrollment starting at `enrolledAt` ends under the course's access policy:
 * - LIFETIME → null (never);
 * - DAYS_AFTER_ENROLLMENT → `accessDays` × 24 h after enrolling;
 * - FIXED_DATE → the course's `accessEndsAt` (stored as an exact instant: the admin UI sends
 *   end-of-day IST, PRD A10).
 * Throws AccessPolicyError when the policy is incomplete (the publish rules prevent this).
 */
export function computeExpiresAt(course: CourseAccessPolicy, enrolledAt: Date): Date | null {
  switch (course.accessPolicy) {
    case 'LIFETIME':
      return null;
    case 'DAYS_AFTER_ENROLLMENT':
      if (!course.accessDays || course.accessDays < 1) {
        throw new AccessPolicyError('The course has no access duration.');
      }
      return new Date(enrolledAt.getTime() + course.accessDays * DAY_MS);
    case 'FIXED_DATE':
      if (!course.accessEndsAt) throw new AccessPolicyError('The course has no access end date.');
      return new Date(course.accessEndsAt.getTime());
  }
}

/**
 * Why enrolling at `now` would give no access, or null: a FIXED_DATE course whose end date has
 * passed (publishing checks the date only once), or an incomplete policy. Checkout refuses such
 * a course before any money is taken, since the enrollment would be refused after capture.
 */
export function accessWindowProblem(course: CourseAccessPolicy, now: Date): string | null {
  let expiresAt: Date | null;
  try {
    expiresAt = computeExpiresAt(course, now);
  } catch (err) {
    if (err instanceof AccessPolicyError) return err.message;
    throw err;
  }
  if (expiresAt !== null && expiresAt.getTime() <= now.getTime()) {
    return 'The access period of this course has ended.';
  }
  return null;
}

export interface EnrollmentState {
  status: EnrollmentStatus;
  expiresAt: Date | null;
}

/** ACTIVE enrollments whose end date has passed count as EXPIRED before the job flips them. */
export function effectiveStatus(enrollment: EnrollmentState, now: Date): EnrollmentStatus {
  if (
    enrollment.status === 'ACTIVE' &&
    enrollment.expiresAt !== null &&
    enrollment.expiresAt.getTime() <= now.getTime()
  ) {
    return 'EXPIRED';
  }
  return enrollment.status;
}

export type SelfEnrollmentBlock =
  'ALREADY_ENROLLED' | 'ENROLLMENT_REVOKED' | 'REPURCHASE_NOT_ALLOWED';

/**
 * Why a student may not enroll themselves (free enrollment now, purchase in Phase 8), or null.
 * `latest` is the student's current ACTIVE enrollment if any, otherwise their most recent one.
 * - still has access → ALREADY_ENROLLED;
 * - latest enrollment was revoked by an admin → ENROLLMENT_REVOKED (a deliberate removal is
 *   not undone by self-service; an admin can enroll them again manually);
 * - access ended and the course does not allow repurchase → REPURCHASE_NOT_ALLOWED.
 * Admin manual enrollment ignores the last two rules.
 */
export function selfEnrollmentBlock(
  latest: EnrollmentState | null,
  course: { allowRepurchase: boolean },
  now: Date,
): SelfEnrollmentBlock | null {
  if (!latest) return null;
  const status = effectiveStatus(latest, now);
  if (status === 'ACTIVE') return 'ALREADY_ENROLLED';
  if (status === 'REVOKED') return 'ENROLLMENT_REVOKED';
  return course.allowRepurchase ? null : 'REPURCHASE_NOT_ALLOWED';
}

/** The `activeKey` that makes at most one ACTIVE enrollment per user and course (DB unique). */
export function activeEnrollmentKey(userId: string, courseId: string): string {
  return `${userId}:${courseId}`;
}

/** What a buyer pays before coupons: the sale price when set, else the list price. */
export function effectivePricePaise(course: {
  pricePaise: number;
  salePricePaise: number | null;
}): number {
  return course.salePricePaise ?? course.pricePaise;
}
