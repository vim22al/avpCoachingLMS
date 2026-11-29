import type { Prisma } from '../../generated/prisma/client.js';
import { recordAudit } from '../audit/audit.service.js';
import type { RequestMeta } from '../auth/auth-context.js';

// Certificates follow course access (owner decision 2026-11-29): when a student's enrollment is
// revoked — a refund that takes access away, or an admin's revoke — their certificate for that
// course is revoked with it, so it no longer verifies as a completed course. Kept free of the
// certificate service's other imports so payments and enrollments can use it.

/** `activeKey` of a student's valid certificate for a course (NULL once revoked; unique). */
export const certificateActiveKey = (userId: string, courseId: string) => `${userId}:${courseId}`;

/**
 * Marks a certificate revoked with its enrollment rather than by an admin's own decision: such
 * a certificate has no `revokedById`, and enrolling again and completing the course issues a new
 * one. A certificate an admin revoked on purpose is never re-issued.
 */
export const revokedWithEnrollment = { revokedAt: { not: null }, revokedById: null } as const;

export interface RevokeWithEnrollmentInput {
  userId: string;
  courseId: string;
  /** Shown to admins and stored on the certificate (cut to 255 characters). */
  reason: string;
  /** Who revoked the enrollment (for the audit log); null for the system. */
  actorUserId: string | null;
  now: Date;
  meta?: RequestMeta;
}

/**
 * Revokes the student's valid certificate for the course, if they have one, inside the caller's
 * transaction (the one that revokes the enrollment). Returns whether one was revoked.
 */
export async function revokeCertificateWithEnrollment(
  tx: Prisma.TransactionClient,
  input: RevokeWithEnrollmentInput,
): Promise<boolean> {
  const activeKey = certificateActiveKey(input.userId, input.courseId);
  const certificate = await tx.certificate.findUnique({
    where: { activeKey },
    select: { id: true, certificateNumber: true },
  });
  if (!certificate) return false;
  // Conditional on still being valid: an admin's revoke at the same moment wins, once.
  const { count } = await tx.certificate.updateMany({
    where: { id: certificate.id, activeKey },
    data: {
      revokedAt: input.now,
      revokedReason: input.reason.slice(0, 255),
      revokedById: null,
      activeKey: null,
    },
  });
  if (count === 0) return false;
  await recordAudit(tx, {
    actorUserId: input.actorUserId,
    action: 'certificate.revoke',
    entityType: 'Certificate',
    entityId: certificate.id,
    metadata: {
      userId: input.userId,
      courseId: input.courseId,
      certificateNumber: certificate.certificateNumber,
      reason: input.reason,
      withEnrollment: true,
    },
    ...(input.meta ? { meta: input.meta } : {}),
  });
  return true;
}
