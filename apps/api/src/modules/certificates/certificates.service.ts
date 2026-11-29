import { randomInt } from 'node:crypto';
import type { Logger } from 'pino';
import {
  API_BASE_PATH,
  buildPaginationMeta,
  SITE_DEFAULTS,
  siteSectionSchemas,
  type AdminCertificate,
  type AdminCertificateListQuery,
  type AdminCertificateListResponse,
  type CertificateDetail,
  type CertificateVerification,
  type MyCertificate,
  type RevokeCertificateRequest,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { AppError } from '../../utils/app-error.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { isUniqueViolation, notFound, toIso } from '../courses/course-helpers.js';
import { progressCounts } from '../learning/learning.service.js';
import { assertFeatureEnabled, isFeatureEnabled } from '../settings/feature-flags.js';
import { certificateActiveKey, revokedWithEnrollment } from './certificate-revocation.js';

// Certificates of completion (PRD §4.14, docs/API.md §4 and §9; contracts in
// packages/shared/src/schemas/certificates.ts).
// - Issued once per student and course when every published lesson is complete: right after the
//   completing progress report / "mark complete" / quiz pass, and on GET /me/certificates for
//   courses completed while the feature was off. Concurrent completions create one certificate:
//   `activeKey` is unique. A student whose certificate an admin revoked never gets another
//   automatically — that revocation is deliberate. One revoked with the student's enrollment
//   (refund or enrollment revoke, certificate-revocation.ts) is replaced once they have access
//   again and the course is complete.
// - Flag off: student and admin routes are 404 and nothing is issued; public verification of
//   certificates already issued keeps working (a certificate on someone's CV must stay
//   checkable).

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const BRAND_SETTING_KEY = 'site.brand';

/** `CERT-XXXX-XXXX-XXXX-XXXX`: 16 random Crockford base32 characters (80 bits). */
export function newCertificateNumber(): string {
  const groups: string[] = [];
  for (let g = 0; g < 4; g += 1) {
    let group = '';
    for (let i = 0; i < 4; i += 1) group += CROCKFORD.charAt(randomInt(32));
    groups.push(group);
  }
  return `CERT-${groups.join('-')}`;
}

export { certificateActiveKey };

/** Certificates that stop a new one being issued: valid ones, and ones an admin revoked. */
const blockingCertificate = {
  OR: [{ revokedAt: null }, { revokedById: { not: null } }],
} as const satisfies Prisma.CertificateWhereInput;

export type IssueOutcome = 'issued' | 'exists' | 'incomplete' | 'disabled';

const myCertificateSelect = {
  id: true,
  certificateNumber: true,
  issuedAt: true,
  revokedAt: true,
  course: { select: { id: true, title: true, slug: true } },
} as const satisfies Prisma.CertificateSelect;

type MyCertificateRow = Prisma.CertificateGetPayload<{ select: typeof myCertificateSelect }>;

function toMyCertificate(row: MyCertificateRow): MyCertificate {
  return {
    id: row.id,
    certificateNumber: row.certificateNumber,
    course: row.course,
    issuedAt: row.issuedAt.toISOString(),
    revoked: row.revokedAt !== null,
    revokedAt: toIso(row.revokedAt),
  };
}

const adminCertificateSelect = {
  ...myCertificateSelect,
  revokedReason: true,
  user: { select: { id: true, name: true, email: true } },
  revokedBy: { select: { id: true, name: true } },
} as const satisfies Prisma.CertificateSelect;

type AdminCertificateRow = Prisma.CertificateGetPayload<{
  select: typeof adminCertificateSelect;
}>;

function toAdminCertificate(row: AdminCertificateRow): AdminCertificate {
  return {
    id: row.id,
    certificateNumber: row.certificateNumber,
    user: row.user,
    course: row.course,
    issuedAt: row.issuedAt.toISOString(),
    revokedAt: toIso(row.revokedAt),
    revokedReason: row.revokedReason,
    revokedBy: row.revokedBy,
  };
}

const certificateNotFound = () => notFound('Certificate');

export interface CertificateServiceDeps {
  prisma: PrismaClient;
  logger: Logger;
}

export function createCertificateService({ prisma, logger }: CertificateServiceDeps) {
  /**
   * Issues the student's certificate for the course if the feature is on, every published
   * lesson is complete and they have none yet. Safe to call repeatedly and concurrently.
   */
  async function issueIfComplete(
    userId: string,
    courseId: string,
    now = new Date(),
  ): Promise<IssueOutcome> {
    if (!(await isFeatureEnabled(prisma, 'certificates'))) return 'disabled';
    const counts = (await progressCounts(prisma, userId, [courseId])).get(courseId);
    if (!counts || counts.total === 0 || counts.completed < counts.total) return 'incomplete';
    const existing = await prisma.certificate.findFirst({
      where: { userId, courseId, ...blockingCertificate },
      select: { id: true },
    });
    if (existing) return 'exists';
    // Only a certificate revoked with an earlier enrollment: a new one needs access again (a
    // refunded student must not get it back by finishing a free preview lesson).
    const revokedEarlier = await prisma.certificate.count({
      where: { userId, courseId, ...revokedWithEnrollment },
    });
    if (revokedEarlier > 0) {
      const active = await prisma.enrollment.count({
        where: { userId, courseId, status: 'ACTIVE' },
      });
      if (active === 0) return 'exists';
    }
    for (let attempt = 1; ; attempt += 1) {
      try {
        const created = await prisma.certificate.create({
          data: {
            certificateNumber: newCertificateNumber(),
            userId,
            courseId,
            activeKey: certificateActiveKey(userId, courseId),
            issuedAt: now,
          },
          select: { id: true },
        });
        logger.info({ certificateId: created.id, userId, courseId }, 'Certificate issued');
        return 'issued';
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        // Another request issued it first (activeKey), or — practically never — the random
        // number already exists: then try a new number.
        const raced = await prisma.certificate.findFirst({
          where: { userId, courseId, ...blockingCertificate },
          select: { id: true },
        });
        if (raced || attempt >= 3) return 'exists';
      }
    }
  }

  /** Issues certificates for courses the student completed before the feature was on. */
  async function backfill(userId: string, now: Date): Promise<void> {
    const enrollments = await prisma.enrollment.findMany({
      where: {
        userId,
        status: 'ACTIVE',
        course: {
          status: { not: 'DRAFT' },
          certificates: { none: { userId, ...blockingCertificate } },
        },
      },
      select: { courseId: true },
    });
    const courseIds = [...new Set(enrollments.map((row) => row.courseId))];
    if (courseIds.length === 0) return;
    const counts = await progressCounts(prisma, userId, courseIds);
    for (const [courseId, count] of counts) {
      if (count.total > 0 && count.completed >= count.total) {
        await issueIfComplete(userId, courseId, now);
      }
    }
  }

  async function issuerName(): Promise<string> {
    const row = await prisma.siteSetting.findUnique({
      where: { key: BRAND_SETTING_KEY },
      select: { value: true },
    });
    const parsed = siteSectionSchemas.brand.safeParse(row?.value);
    return parsed.success ? parsed.data.name : SITE_DEFAULTS.brand.name;
  }

  return {
    issueIfComplete,

    /** 404 unless the `certificates` feature is on (route guard). */
    ensureEnabled: () => assertFeatureEnabled(prisma, 'certificates'),

    /** GET /me/certificates — newest first (revoked ones included, marked). */
    async listMine(auth: AuthContext): Promise<MyCertificate[]> {
      await assertFeatureEnabled(prisma, 'certificates');
      await backfill(auth.user.id, new Date());
      const rows = await prisma.certificate.findMany({
        where: { userId: auth.user.id },
        orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
        select: myCertificateSelect,
      });
      return rows.map(toMyCertificate);
    },

    /** GET /me/certificates/:certificateId — another student's certificate is a 404. */
    async getMine(auth: AuthContext, certificateId: string): Promise<CertificateDetail> {
      await assertFeatureEnabled(prisma, 'certificates');
      const row = await prisma.certificate.findFirst({
        where: { id: certificateId, userId: auth.user.id },
        select: { ...myCertificateSelect, user: { select: { name: true } } },
      });
      if (!row) throw certificateNotFound();
      return {
        ...toMyCertificate(row),
        studentName: row.user.name,
        issuerName: await issuerName(),
        verificationPath: `${API_BASE_PATH}/certificates/${row.certificateNumber}`,
      };
    },

    /** GET /certificates/:number — public; only what a verifier needs. */
    async verify(certificateNumber: string): Promise<CertificateVerification> {
      const row = await prisma.certificate.findUnique({
        where: { certificateNumber },
        select: {
          certificateNumber: true,
          issuedAt: true,
          revokedAt: true,
          user: { select: { name: true } },
          course: { select: { title: true } },
        },
      });
      if (!row) throw certificateNotFound();
      const revoked = row.revokedAt !== null;
      return {
        valid: !revoked,
        certificateNumber: row.certificateNumber,
        studentName: row.user.name,
        courseTitle: row.course.title,
        issuedAt: row.issuedAt.toISOString(),
        revoked,
      };
    },

    /** GET /admin/certificates */
    async adminList(query: AdminCertificateListQuery): Promise<AdminCertificateListResponse> {
      await assertFeatureEnabled(prisma, 'certificates');
      const where: Prisma.CertificateWhereInput = {
        AND: [
          query.courseId ? { courseId: query.courseId } : {},
          query.userId ? { userId: query.userId } : {},
          query.state === 'valid' ? { revokedAt: null } : {},
          query.state === 'revoked' ? { revokedAt: { not: null } } : {},
          query.q
            ? {
                OR: [
                  { certificateNumber: { contains: query.q.toUpperCase() } },
                  { user: { email: { contains: query.q } } },
                  { user: { name: { contains: query.q } } },
                ],
              }
            : {},
        ],
      };
      const [total, rows] = await Promise.all([
        prisma.certificate.count({ where }),
        prisma.certificate.findMany({
          where,
          orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: adminCertificateSelect,
        }),
      ]);
      return { data: rows.map(toAdminCertificate), meta: buildPaginationMeta(query, total) };
    },

    /** POST /admin/certificates/:certificateId/revoke — audit-logged; cannot be undone. */
    async revoke(
      auth: AuthContext,
      certificateId: string,
      input: RevokeCertificateRequest,
      meta: RequestMeta,
    ): Promise<AdminCertificate> {
      await assertFeatureEnabled(prisma, 'certificates');
      await runTransaction(prisma, async (tx) => {
        const rows = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM certificates WHERE id = ${certificateId} FOR UPDATE`;
        if (rows.length === 0) throw certificateNotFound();
        const current = await tx.certificate.findUniqueOrThrow({
          where: { id: certificateId },
          select: { revokedAt: true, userId: true, courseId: true, certificateNumber: true },
        });
        if (current.revokedAt) {
          throw new AppError(409, 'ILLEGAL_STATE', 'This certificate is already revoked.');
        }
        await tx.certificate.update({
          where: { id: certificateId },
          data: {
            revokedAt: new Date(),
            revokedReason: input.reason,
            revokedById: auth.user.id,
            activeKey: null,
          },
        });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'certificate.revoke',
          entityType: 'Certificate',
          entityId: certificateId,
          metadata: {
            userId: current.userId,
            courseId: current.courseId,
            certificateNumber: current.certificateNumber,
            reason: input.reason,
          },
          meta,
        });
      });
      const row = await prisma.certificate.findUniqueOrThrow({
        where: { id: certificateId },
        select: adminCertificateSelect,
      });
      return toAdminCertificate(row);
    },
  };
}

export type CertificateService = ReturnType<typeof createCertificateService>;
