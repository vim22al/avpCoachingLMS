import type { Logger } from 'pino';
import {
  buildPaginationMeta,
  type AdminEnrollment,
  type AdminEnrollmentListQuery,
  type AdminEnrollmentListResponse,
  type CourseAccessResponse,
  type CreateManualEnrollmentRequest,
  type EnrollmentSource,
  type ExtendEnrollmentRequest,
  type RevokeEnrollmentRequest,
  type StudentEnrollment,
} from '@avp/shared';
import type { CourseStatus, Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { AppError } from '../../utils/app-error.js';
import { recordAudit, type Db } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { revokeCertificateWithEnrollment } from '../certificates/certificate-revocation.js';
import { isUniqueViolation, notFound, toIso, validationError } from '../courses/course-helpers.js';
import { queueEnrollmentConfirmation } from '../notifications/notifications.service.js';
import {
  AccessPolicyError,
  activeEnrollmentKey,
  computeExpiresAt,
  effectivePricePaise,
  effectiveStatus,
  selfEnrollmentBlock,
  type EnrollmentState,
  type SelfEnrollmentBlock,
} from './enrollment-rules.js';

// Enrollment & access (docs/PRD.md §4.9, API.md §5 and §8). Every enrollment is created by
// `createEnrollment`, inside the caller's transaction; the `activeKey` unique column guarantees
// at most one ACTIVE enrollment per student and course even under concurrent requests.

type Tx = Prisma.TransactionClient;

export interface EnrollmentServiceDeps {
  prisma: PrismaClient;
  logger: Logger;
}

const enrollmentSelect = {
  id: true,
  userId: true,
  courseId: true,
  orderId: true,
  source: true,
  status: true,
  enrolledAt: true,
  expiresAt: true,
} as const satisfies Prisma.EnrollmentSelect;

export type EnrollmentRow = Prisma.EnrollmentGetPayload<{ select: typeof enrollmentSelect }>;

export function toStudentEnrollment(
  row: Pick<EnrollmentRow, 'id' | 'courseId' | 'source' | 'status' | 'enrolledAt' | 'expiresAt'>,
  now: Date,
): StudentEnrollment {
  return {
    id: row.id,
    courseId: row.courseId,
    source: row.source,
    status: effectiveStatus(row, now),
    enrolledAt: row.enrolledAt.toISOString(),
    expiresAt: toIso(row.expiresAt),
  };
}

const BLOCK_ERRORS: Record<SelfEnrollmentBlock, () => AppError> = {
  ALREADY_ENROLLED: () =>
    new AppError(409, 'ALREADY_ENROLLED', 'You are already enrolled in this course.'),
  ENROLLMENT_REVOKED: () =>
    new AppError(
      403,
      'ENROLLMENT_REVOKED',
      'Your access to this course was removed. Please contact support.',
    ),
  REPURCHASE_NOT_ALLOWED: () =>
    new AppError(
      409,
      'REPURCHASE_NOT_ALLOWED',
      'Your access to this course has ended and it cannot be taken again.',
    ),
};

const alreadyEnrolled = BLOCK_ERRORS.ALREADY_ENROLLED;

/** The client error for a self-service block (free enrollment, checkout). */
export function enrollmentBlockError(block: SelfEnrollmentBlock): AppError {
  return BLOCK_ERRORS[block]();
}

/** The student's ACTIVE enrollment in the course if any, otherwise their most recent one. */
export async function latestEnrollment(
  db: Db,
  userId: string,
  courseId: string,
): Promise<(EnrollmentRow & EnrollmentState) | null> {
  const active = await db.enrollment.findFirst({
    where: { userId, courseId, status: 'ACTIVE' },
    select: enrollmentSelect,
  });
  return (
    active ??
    db.enrollment.findFirst({
      where: { userId, courseId },
      orderBy: [{ enrolledAt: 'desc' }, { id: 'desc' }],
      select: enrollmentSelect,
    })
  );
}

export interface CreateEnrollmentInput {
  userId: string;
  courseId: string;
  source: EnrollmentSource;
  orderId?: string | null;
  grantedById?: string | null;
  manualReason?: string | null;
  /** Left out → computed from the course's access policy; null → no end date. */
  expiresAt?: Date | null;
  /**
   * Self-service enrollments (free, purchase) also honour a revoke and `allowRepurchase`;
   * admin manual enrollments only refuse a student who still has access.
   */
  selfService: boolean;
  /** Course statuses that may receive the enrollment; anything else → 404. */
  allowedCourseStatuses: readonly CourseStatus[];
  now: Date;
}

/**
 * Creates an ACTIVE enrollment inside the caller's transaction (Phase 8 payments call this from
 * their own transaction). An ACTIVE enrollment that has already passed its end date is first
 * marked EXPIRED so its `activeKey` is free. A concurrent duplicate fails on the unique
 * `activeKey` and is reported as 409 ALREADY_ENROLLED.
 */
export async function createEnrollment(
  tx: Tx,
  input: CreateEnrollmentInput,
): Promise<EnrollmentRow> {
  const course = await tx.course.findUnique({
    where: { id: input.courseId },
    select: {
      title: true,
      status: true,
      allowRepurchase: true,
      accessPolicy: true,
      accessDays: true,
      accessEndsAt: true,
    },
  });
  if (!course || !input.allowedCourseStatuses.includes(course.status)) throw notFound('Course');

  const latest = await latestEnrollment(tx, input.userId, input.courseId);
  if (input.selfService) {
    const block = selfEnrollmentBlock(latest, course, input.now);
    if (block) throw BLOCK_ERRORS[block]();
  } else if (latest && effectiveStatus(latest, input.now) === 'ACTIVE') {
    throw alreadyEnrolled();
  }

  let expiresAt: Date | null;
  try {
    expiresAt =
      input.expiresAt !== undefined ? input.expiresAt : computeExpiresAt(course, input.now);
  } catch (err) {
    if (err instanceof AccessPolicyError) throw new AppError(409, 'ILLEGAL_STATE', err.message);
    throw err;
  }
  if (expiresAt !== null && expiresAt.getTime() <= input.now.getTime()) {
    throw new AppError(409, 'ILLEGAL_STATE', 'The access period of this course has ended.');
  }

  if (latest?.status === 'ACTIVE') {
    // Lapsed but not yet flipped by the expiry job.
    await tx.enrollment.updateMany({
      where: { id: latest.id, status: 'ACTIVE' },
      data: { status: 'EXPIRED', activeKey: null },
    });
  }
  let created: EnrollmentRow;
  try {
    created = await tx.enrollment.create({
      data: {
        userId: input.userId,
        courseId: input.courseId,
        orderId: input.orderId ?? null,
        source: input.source,
        status: 'ACTIVE',
        activeKey: activeEnrollmentKey(input.userId, input.courseId),
        enrolledAt: input.now,
        expiresAt,
        grantedById: input.grantedById ?? null,
        manualReason: input.manualReason ?? null,
      },
      select: enrollmentSelect,
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw alreadyEnrolled();
    throw err;
  }
  // Free and manual enrollments get a confirmation email (outbox); a purchase already gets
  // its purchase confirmation, which links to the course.
  if (input.source !== 'PURCHASE') {
    await queueEnrollmentConfirmation(tx, created, course.title);
  }
  return created;
}

const adminEnrollmentSelect = {
  ...enrollmentSelect,
  revokedAt: true,
  revokedReason: true,
  manualReason: true,
  user: { select: { id: true, name: true, email: true } },
  course: { select: { id: true, slug: true, title: true } },
  grantedBy: { select: { id: true, name: true } },
} as const satisfies Prisma.EnrollmentSelect;

type AdminEnrollmentRow = Prisma.EnrollmentGetPayload<{ select: typeof adminEnrollmentSelect }>;

function toAdminEnrollment(row: AdminEnrollmentRow, now: Date): AdminEnrollment {
  return {
    id: row.id,
    user: { id: row.user.id, name: row.user.name, email: row.user.email },
    course: { id: row.course.id, slug: row.course.slug, title: row.course.title },
    source: row.source,
    status: effectiveStatus(row, now),
    enrolledAt: row.enrolledAt.toISOString(),
    expiresAt: toIso(row.expiresAt),
    revokedAt: toIso(row.revokedAt),
    revokedReason: row.revokedReason,
    manualReason: row.manualReason,
    grantedBy: row.grantedBy ? { id: row.grantedBy.id, name: row.grantedBy.name } : null,
    orderId: row.orderId,
  };
}

/** Prisma filter for an effective status (ACTIVE past its end date counts as EXPIRED). */
function effectiveStatusWhere(
  status: AdminEnrollmentListQuery['status'],
  now: Date,
): Prisma.EnrollmentWhereInput {
  switch (status) {
    case undefined:
      return {};
    case 'ACTIVE':
      return { status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
    case 'EXPIRED':
      return { OR: [{ status: 'EXPIRED' }, { status: 'ACTIVE', expiresAt: { lte: now } }] };
    case 'REVOKED':
      return { status: 'REVOKED' };
  }
}

/** A new end date from an admin: null (no end) or strictly in the future. */
function futureOrNull(value: string | null | undefined, now: Date): Date | null | undefined {
  if (value === undefined || value === null) return value;
  const date = new Date(value);
  if (date.getTime() <= now.getTime()) {
    throw validationError('expiresAt', 'The end date must be in the future');
  }
  return date;
}

const enrollmentNotFound = () => notFound('Enrollment');

export function createEnrollmentService({ prisma, logger }: EnrollmentServiceDeps) {
  async function loadAdmin(id: string, now: Date): Promise<AdminEnrollment> {
    const row = await prisma.enrollment.findUnique({
      where: { id },
      select: adminEnrollmentSelect,
    });
    if (!row) throw enrollmentNotFound();
    return toAdminEnrollment(row, now);
  }

  /** Locks one enrollment row for a status change (404 if missing). */
  async function lockEnrollment(tx: Tx, id: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM enrollments WHERE id = ${id} FOR UPDATE`;
    if (rows.length === 0) throw enrollmentNotFound();
    return tx.enrollment.findUniqueOrThrow({ where: { id }, select: enrollmentSelect });
  }

  return {
    /** POST /learn/courses/:courseId/enroll-free — `verified` students, free published courses. */
    async enrollFree(
      auth: AuthContext,
      courseId: string,
      meta: RequestMeta,
    ): Promise<StudentEnrollment> {
      const now = new Date();
      const row = await runTransaction(prisma, async (tx) => {
        const course = await tx.course.findUnique({
          where: { id: courseId },
          select: { status: true, pricePaise: true, salePricePaise: true },
        });
        if (course?.status !== 'PUBLISHED') throw notFound('Course');
        if (effectivePricePaise(course) > 0) {
          throw new AppError(409, 'ILLEGAL_STATE', 'This course is not free. Buy it to enroll.');
        }
        const enrollment = await createEnrollment(tx, {
          userId: auth.user.id,
          courseId,
          source: 'FREE',
          selfService: true,
          allowedCourseStatuses: ['PUBLISHED'],
          now,
        });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'enrollment.create_free',
          entityType: 'Enrollment',
          entityId: enrollment.id,
          metadata: { courseId },
          meta,
        });
        return enrollment;
      });
      return toStudentEnrollment(row, now);
    },

    /** GET /me/courses/:courseId/access */
    async courseAccess(auth: AuthContext, courseId: string): Promise<CourseAccessResponse> {
      const now = new Date();
      const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { status: true, allowRepurchase: true },
      });
      const latest = course ? await latestEnrollment(prisma, auth.user.id, courseId) : null;
      // Draft courses exist only for students who were already enrolled.
      if (!course || (course.status === 'DRAFT' && !latest)) throw notFound('Course');
      const status = latest ? effectiveStatus(latest, now) : null;
      return {
        enrolled: status === 'ACTIVE' && course.status !== 'DRAFT',
        status,
        expiresAt: latest ? toIso(latest.expiresAt) : null,
        canRepurchase:
          course.status === 'PUBLISHED' && selfEnrollmentBlock(latest, course, now) === null,
      };
    },

    /** GET /admin/enrollments */
    async adminList(query: AdminEnrollmentListQuery): Promise<AdminEnrollmentListResponse> {
      const now = new Date();
      const where: Prisma.EnrollmentWhereInput = {
        AND: [
          query.courseId ? { courseId: query.courseId } : {},
          query.userId ? { userId: query.userId } : {},
          effectiveStatusWhere(query.status, now),
          query.q
            ? { user: { OR: [{ email: { contains: query.q } }, { name: { contains: query.q } }] } }
            : {},
        ],
      };
      const [total, rows] = await Promise.all([
        prisma.enrollment.count({ where }),
        prisma.enrollment.findMany({
          where,
          orderBy: [{ enrolledAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: adminEnrollmentSelect,
        }),
      ]);
      return {
        data: rows.map((row) => toAdminEnrollment(row, now)),
        meta: buildPaginationMeta(query, total),
      };
    },

    /** POST /admin/enrollments — manual enrollment with a reason (audit-logged). */
    async adminEnroll(
      auth: AuthContext,
      input: CreateManualEnrollmentRequest,
      meta: RequestMeta,
    ): Promise<AdminEnrollment> {
      const now = new Date();
      const expiresAt = futureOrNull(input.expiresAt, now);
      const id = await runTransaction(prisma, async (tx) => {
        const user = await tx.user.findUnique({
          where: { id: input.userId },
          select: { id: true },
        });
        if (!user) throw notFound('Student');
        const enrollment = await createEnrollment(tx, {
          userId: input.userId,
          courseId: input.courseId,
          source: 'MANUAL',
          grantedById: auth.user.id,
          manualReason: input.reason,
          ...(expiresAt !== undefined ? { expiresAt } : {}),
          selfService: false,
          // Not DRAFT: a draft course cannot be studied. ARCHIVED is allowed (restoring access).
          allowedCourseStatuses: ['PUBLISHED', 'ARCHIVED'],
          now,
        });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'enrollment.manual_create',
          entityType: 'Enrollment',
          entityId: enrollment.id,
          metadata: {
            userId: input.userId,
            courseId: input.courseId,
            reason: input.reason,
            expiresAt: toIso(enrollment.expiresAt),
          },
          meta,
        });
        return enrollment.id;
      });
      return loadAdmin(id, now);
    },

    /** POST /admin/enrollments/:id/revoke — ACTIVE or EXPIRED → REVOKED (progress is kept). */
    async revoke(
      auth: AuthContext,
      id: string,
      input: RevokeEnrollmentRequest,
      meta: RequestMeta,
    ): Promise<AdminEnrollment> {
      const now = new Date();
      await runTransaction(prisma, async (tx) => {
        const current = await lockEnrollment(tx, id);
        if (current.status === 'REVOKED') {
          throw new AppError(409, 'ILLEGAL_STATE', 'This enrollment is already revoked.');
        }
        await tx.enrollment.update({
          where: { id },
          data: {
            status: 'REVOKED',
            activeKey: null,
            revokedAt: now,
            revokedReason: input.reason,
          },
        });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'enrollment.revoke',
          entityType: 'Enrollment',
          entityId: id,
          metadata: {
            userId: current.userId,
            courseId: current.courseId,
            previousStatus: current.status,
            reason: input.reason,
          },
          meta,
        });
        // The course is no longer theirs, so its certificate stops verifying (2026-11-29).
        await revokeCertificateWithEnrollment(tx, {
          userId: current.userId,
          courseId: current.courseId,
          reason: `Revoked with the enrollment: ${input.reason}`,
          actorUserId: auth.user.id,
          now,
          meta,
        });
      });
      return loadAdmin(id, now);
    },

    /**
     * POST /admin/enrollments/:id/extend — sets a new end date (or none). An EXPIRED
     * enrollment becomes ACTIVE again, unless the student has another active one (409).
     * Revoked enrollments are not extended: enroll the student again instead.
     */
    async extend(
      auth: AuthContext,
      id: string,
      input: ExtendEnrollmentRequest,
      meta: RequestMeta,
    ): Promise<AdminEnrollment> {
      const now = new Date();
      const expiresAt = futureOrNull(input.expiresAt, now) ?? null;
      await runTransaction(prisma, async (tx) => {
        const current = await lockEnrollment(tx, id);
        if (current.status === 'REVOKED') {
          throw new AppError(
            409,
            'ILLEGAL_STATE',
            'A revoked enrollment cannot be extended. Enroll the student again instead.',
          );
        }
        try {
          await tx.enrollment.update({
            where: { id },
            data: {
              expiresAt,
              status: 'ACTIVE',
              activeKey: activeEnrollmentKey(current.userId, current.courseId),
            },
          });
        } catch (err) {
          if (isUniqueViolation(err)) {
            throw new AppError(
              409,
              'ALREADY_ENROLLED',
              'The student has another active enrollment in this course.',
            );
          }
          throw err;
        }
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'enrollment.extend',
          entityType: 'Enrollment',
          entityId: id,
          metadata: {
            userId: current.userId,
            courseId: current.courseId,
            previousStatus: current.status,
            previousExpiresAt: toIso(current.expiresAt),
            expiresAt: toIso(expiresAt),
            ...(input.reason ? { reason: input.reason } : {}),
          },
          meta,
        });
      });
      return loadAdmin(id, now);
    },

    /**
     * The `expire-enrollments` job: ACTIVE enrollments past their end date → EXPIRED. Access
     * checks already treat them as expired; this keeps statuses and reports accurate. Idempotent.
     */
    async expireLapsed(now = new Date()): Promise<{ expired: number }> {
      const result = await prisma.enrollment.updateMany({
        where: { status: 'ACTIVE', expiresAt: { lte: now } },
        data: { status: 'EXPIRED', activeKey: null },
      });
      if (result.count > 0) logger.info({ expired: result.count }, 'Enrollments expired');
      return { expired: result.count };
    },
  };
}

export type EnrollmentService = ReturnType<typeof createEnrollmentService>;
