import type { PrismaClient } from '../../lib/prisma.js';
import { AppError } from '../../utils/app-error.js';
import type { Db } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth-context.js';

// The single lesson-access rule (docs/SECURITY.md §5, ARCHITECTURE.md §5.3), shared by video
// playback now and resource downloads in Phase 7.

/** The lesson facts an access decision needs. */
export interface LessonForAccess {
  id: string;
  courseId: string;
  isPreview: boolean;
  isPublished: boolean;
  archivedAt: Date | null;
  course: { status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' };
}

export const lessonForAccessSelect = {
  id: true,
  courseId: true,
  isPreview: true,
  isPublished: true,
  archivedAt: true,
  course: { select: { status: true } },
} as const;

export type CourseAccess =
  | { ok: true }
  | { ok: false; code: 'ENROLLMENT_REQUIRED' | 'ENROLLMENT_EXPIRED' | 'ENROLLMENT_REVOKED' };

/**
 * Whether the user may study the course now: an ACTIVE enrollment whose end date (if any) is
 * still ahead. An ACTIVE enrollment past its end date counts as expired even before the
 * expiry job flips it. Otherwise the latest enrollment explains the refusal.
 */
export async function getCourseAccess(
  db: Db,
  userId: string,
  courseId: string,
  now: Date,
): Promise<CourseAccess> {
  const active = await db.enrollment.findFirst({
    where: { userId, courseId, status: 'ACTIVE' },
    select: { expiresAt: true },
  });
  if (active) {
    return active.expiresAt === null || active.expiresAt > now
      ? { ok: true }
      : { ok: false, code: 'ENROLLMENT_EXPIRED' };
  }
  const latest = await db.enrollment.findFirst({
    where: { userId, courseId },
    orderBy: [{ enrolledAt: 'desc' }, { id: 'desc' }],
    select: { status: true },
  });
  if (latest?.status === 'REVOKED') return { ok: false, code: 'ENROLLMENT_REVOKED' };
  if (latest?.status === 'EXPIRED') return { ok: false, code: 'ENROLLMENT_EXPIRED' };
  return { ok: false, code: 'ENROLLMENT_REQUIRED' };
}

const ACCESS_MESSAGES: Record<Exclude<CourseAccess, { ok: true }>['code'], string> = {
  ENROLLMENT_REQUIRED: 'Enroll in this course to watch this lesson.',
  ENROLLMENT_EXPIRED: 'Your access to this course has ended.',
  ENROLLMENT_REVOKED: 'Your access to this course has been removed.',
};

export const lessonNotFound = () => new AppError(404, 'NOT_FOUND', 'Lesson not found.');

/** Who is asking: the session (if any) and whether a session cookie was just rejected. */
export interface Viewer {
  auth: AuthContext | null;
  sessionRejected: boolean;
}

/**
 * Throws unless the viewer may open the lesson:
 * 1. Missing, deleted or unpublished lessons and DRAFT courses → 404 (existence is not leaked).
 * 2. Preview lessons of PUBLISHED courses are open to everyone.
 * 3. Otherwise a session (401) and current access to the course (403) are required. Enrolled
 *    students keep access to ARCHIVED courses.
 */
export async function assertCanAccessLesson(
  prisma: PrismaClient,
  viewer: Viewer,
  lesson: LessonForAccess | null,
  now: Date,
): Promise<void> {
  if (!lesson || lesson.archivedAt !== null || !lesson.isPublished) throw lessonNotFound();
  if (lesson.course.status === 'DRAFT') throw lessonNotFound();
  if (lesson.isPreview && lesson.course.status === 'PUBLISHED') return;

  if (!viewer.auth) {
    throw viewer.sessionRejected
      ? new AppError(401, 'SESSION_EXPIRED', 'Your session has expired. Please log in again.')
      : new AppError(401, 'UNAUTHENTICATED', 'Please log in to continue.');
  }
  const access = await getCourseAccess(prisma, viewer.auth.user.id, lesson.courseId, now);
  if (!access.ok) throw new AppError(403, access.code, ACCESS_MESSAGES[access.code]);
}
