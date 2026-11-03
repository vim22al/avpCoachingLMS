import {
  buildPaginationMeta,
  type AdminStudentDetail,
  type AdminStudentListItem,
  type AdminStudentListQuery,
  type AdminStudentListResponse,
  type AdminStudentSort,
  type ReactivateStudentRequest,
  type RevokeSessionsResponse,
  type StudentEmailActionResponse,
  type SuspendStudentRequest,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { approximateIp } from '../../utils/ip-approx.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import type { AuthService } from '../auth/auth.service.js';
import { deviceLabelFromUserAgent } from '../auth/device-label.js';
import type { RecoveryService } from '../auth/recovery.service.js';
import { liveSessionWhere, revokeSession, revokeUserSessions } from '../auth/session.service.js';
import { notFound, toIso } from '../courses/course-helpers.js';
import { effectiveStatus } from '../enrollments/enrollment-rules.js';
import { progressCounts } from '../learning/learning.service.js';
import { progressPercent } from '../learning/progress-crediting.js';
import { reactivateUser, suspendUser } from './user-status.service.js';

// Admin student management (docs/API.md §8 "Students", PRD §4.2–4.3).
//
// Scope decision: these routes manage STUDENT accounts only. An ADMIN id — including the
// caller's own — is answered exactly like an unknown id (404), so an admin can never suspend,
// sign out or send recovery emails to themselves or another admin from here. Admins manage
// their own sessions on /me/sessions; admin accounts are created and handled through the CLI.

export interface StudentServiceDeps {
  prisma: PrismaClient;
  recoveryService: RecoveryService;
  authService: AuthService;
}

const RECENT_ORDERS = 10;

const SORTS: Record<AdminStudentSort, Prisma.UserOrderByWithRelationInput[]> = {
  createdAt: [{ createdAt: 'asc' }, { id: 'asc' }],
  '-createdAt': [{ createdAt: 'desc' }, { id: 'desc' }],
  name: [{ name: 'asc' }, { id: 'asc' }],
  '-name': [{ name: 'desc' }, { id: 'desc' }],
  lastLoginAt: [{ lastLoginAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
  '-lastLoginAt': [{ lastLoginAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
};

function listSelect(now: Date) {
  return {
    id: true,
    name: true,
    email: true,
    status: true,
    emailVerifiedAt: true,
    createdAt: true,
    lastLoginAt: true,
    _count: { select: { enrollments: true } },
    enrollments: {
      where: { status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      select: { id: true },
    },
  } as const satisfies Prisma.UserSelect;
}

type ListRow = Prisma.UserGetPayload<{ select: ReturnType<typeof listSelect> }>;

function toListItem(row: ListRow): AdminStudentListItem {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    status: row.status,
    emailVerified: row.emailVerifiedAt !== null,
    createdAt: row.createdAt.toISOString(),
    lastLoginAt: toIso(row.lastLoginAt),
    enrollmentCount: row._count.enrollments,
    activeEnrollmentCount: row.enrollments.length,
  };
}

export function createStudentService({ prisma, recoveryService, authService }: StudentServiceDeps) {
  /** The student's id; 404 for unknown ids and for every non-STUDENT account. */
  async function requireStudent(userId: string): Promise<string> {
    const user = await prisma.user.findFirst({
      where: { id: userId, role: 'STUDENT' },
      select: { id: true },
    });
    if (!user) throw notFound('Student');
    return user.id;
  }

  async function getDetail(userId: string): Promise<AdminStudentDetail> {
    const now = new Date();
    const live = liveSessionWhere(now);
    const row = await prisma.user.findFirst({
      where: { id: userId, role: 'STUDENT' },
      select: {
        ...listSelect(now),
        phone: true,
        enrollments: {
          orderBy: [{ enrolledAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            source: true,
            status: true,
            enrolledAt: true,
            expiresAt: true,
            revokedAt: true,
            revokedReason: true,
            manualReason: true,
            course: { select: { id: true, title: true, slug: true } },
          },
        },
        orders: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: RECENT_ORDERS,
          select: {
            id: true,
            orderNumber: true,
            status: true,
            totalPaise: true,
            currency: true,
            createdAt: true,
            paidAt: true,
            items: { orderBy: { id: 'asc' }, select: { courseTitleSnapshot: true } },
          },
        },
        sessions: {
          where: live,
          orderBy: { lastSeenAt: 'desc' },
          select: {
            id: true,
            ipAddress: true,
            userAgent: true,
            createdAt: true,
            lastSeenAt: true,
            device: { select: { label: true } },
          },
        },
        devices: {
          where: { revokedAt: null, sessions: { some: live } },
          orderBy: { lastSeenAt: 'desc' },
          select: {
            id: true,
            label: true,
            firstSeenAt: true,
            lastSeenAt: true,
            _count: { select: { sessions: { where: live } } },
          },
        },
      },
    });
    if (!row) throw notFound('Student');

    const courseIds = [...new Set(row.enrollments.map((e) => e.course.id))];
    const [counts, totalOrders, totalTickets, openTickets] = await Promise.all([
      progressCounts(prisma, row.id, courseIds),
      prisma.order.count({ where: { userId: row.id } }),
      prisma.supportTicket.count({ where: { userId: row.id } }),
      prisma.supportTicket.count({
        where: { userId: row.id, status: { in: ['OPEN', 'IN_PROGRESS'] } },
      }),
    ]);

    const enrollments = row.enrollments.map((enrollment) => {
      const progress = counts.get(enrollment.course.id) ?? { completed: 0, total: 0 };
      return {
        id: enrollment.id,
        course: enrollment.course,
        source: enrollment.source,
        status: effectiveStatus(enrollment, now),
        enrolledAt: enrollment.enrolledAt.toISOString(),
        expiresAt: toIso(enrollment.expiresAt),
        revokedReason: enrollment.revokedReason,
        manualReason: enrollment.manualReason,
        revokedAt: toIso(enrollment.revokedAt),
        completedLessons: progress.completed,
        totalLessons: progress.total,
        progressPercent: progressPercent(progress.completed, progress.total),
      };
    });

    return {
      id: row.id,
      name: row.name,
      email: row.email,
      status: row.status,
      emailVerified: row.emailVerifiedAt !== null,
      createdAt: row.createdAt.toISOString(),
      lastLoginAt: toIso(row.lastLoginAt),
      enrollmentCount: row._count.enrollments,
      activeEnrollmentCount: enrollments.filter((e) => e.status === 'ACTIVE').length,
      phone: row.phone,
      enrollments,
      orders: {
        total: totalOrders,
        recent: row.orders.map((order) => ({
          id: order.id,
          orderNumber: order.orderNumber,
          status: order.status,
          totalPaise: order.totalPaise,
          currency: order.currency,
          courseTitles: order.items.map((item) => item.courseTitleSnapshot),
          createdAt: order.createdAt.toISOString(),
          paidAt: toIso(order.paidAt),
        })),
      },
      sessions: row.sessions.map((session) => ({
        id: session.id,
        deviceLabel:
          session.device?.label ?? deviceLabelFromUserAgent(session.userAgent ?? undefined),
        ipApprox: approximateIp(session.ipAddress),
        createdAt: session.createdAt.toISOString(),
        lastSeenAt: session.lastSeenAt.toISOString(),
      })),
      devices: row.devices.map((device) => ({
        id: device.id,
        label: device.label,
        firstSeenAt: device.firstSeenAt.toISOString(),
        lastSeenAt: device.lastSeenAt.toISOString(),
        activeSessions: device._count.sessions,
      })),
      supportTickets: { total: totalTickets, open: openTickets },
    };
  }

  return {
    /** GET /admin/students */
    async list(query: AdminStudentListQuery): Promise<AdminStudentListResponse> {
      const now = new Date();
      const where: Prisma.UserWhereInput = {
        role: 'STUDENT',
        ...(query.status ? { status: query.status } : {}),
        ...(query.verified === undefined
          ? {}
          : { emailVerifiedAt: query.verified ? { not: null } : null }),
        ...(query.q
          ? { OR: [{ email: { contains: query.q } }, { name: { contains: query.q } }] }
          : {}),
      };
      const [total, rows] = await Promise.all([
        prisma.user.count({ where }),
        prisma.user.findMany({
          where,
          orderBy: SORTS[query.sort],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: listSelect(now),
        }),
      ]);
      return { data: rows.map(toListItem), meta: buildPaginationMeta(query, total) };
    },

    /** GET /admin/students/:userId */
    get: getDetail,

    /** POST /admin/students/:userId/suspend — status SUSPENDED + every session revoked. */
    async suspend(
      auth: AuthContext,
      userId: string,
      input: SuspendStudentRequest,
      meta: RequestMeta,
    ): Promise<AdminStudentDetail> {
      const id = await requireStudent(userId);
      await suspendUser(prisma, {
        userId: id,
        actorUserId: auth.user.id,
        reason: input.reason,
        meta,
      });
      return getDetail(id);
    },

    /** POST /admin/students/:userId/reactivate */
    async reactivate(
      auth: AuthContext,
      userId: string,
      input: ReactivateStudentRequest,
      meta: RequestMeta,
    ): Promise<AdminStudentDetail> {
      const id = await requireStudent(userId);
      await reactivateUser(prisma, {
        userId: id,
        actorUserId: auth.user.id,
        reason: input.reason,
        meta,
      });
      return getDetail(id);
    },

    /** DELETE /admin/students/:userId/sessions — signs the student out everywhere. */
    async revokeAllSessions(
      auth: AuthContext,
      userId: string,
      meta: RequestMeta,
    ): Promise<RevokeSessionsResponse> {
      const id = await requireStudent(userId);
      const revokedSessions = await runTransaction(prisma, async (tx) => {
        const count = await revokeUserSessions(tx, id, 'ADMIN_REVOKED');
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'session.admin_revoke_all',
          entityType: 'User',
          entityId: id,
          metadata: { revokedSessions: count },
          meta,
        });
        return count;
      });
      return { revokedSessions };
    },

    /** DELETE /admin/students/:userId/sessions/:sessionId — one live session of this student. */
    async revokeSession(
      auth: AuthContext,
      userId: string,
      sessionId: string,
      meta: RequestMeta,
    ): Promise<RevokeSessionsResponse> {
      const id = await requireStudent(userId);
      const session = await prisma.userSession.findFirst({
        where: { id: sessionId, userId: id, ...liveSessionWhere(new Date()) },
        select: { id: true },
      });
      if (!session || !(await revokeSession(prisma, session.id, 'ADMIN_REVOKED'))) {
        throw notFound('Session');
      }
      await recordAudit(prisma, {
        actorUserId: auth.user.id,
        action: 'session.admin_revoke',
        entityType: 'UserSession',
        entityId: session.id,
        metadata: { userId: id },
        meta,
      });
      return { revokedSessions: 1 };
    },

    /** POST /admin/students/:userId/password-reset */
    async sendPasswordReset(
      auth: AuthContext,
      userId: string,
      meta: RequestMeta,
    ): Promise<StudentEmailActionResponse> {
      const id = await requireStudent(userId);
      return { emailSent: await recoveryService.adminSendPasswordReset(id, auth.user.id, meta) };
    },

    /** POST /admin/students/:userId/device-reset */
    async sendDeviceReset(
      auth: AuthContext,
      userId: string,
      meta: RequestMeta,
    ): Promise<StudentEmailActionResponse> {
      const id = await requireStudent(userId);
      return { emailSent: await recoveryService.adminSendDeviceReset(id, auth.user.id, meta) };
    },

    /** POST /admin/students/:userId/resend-verification */
    async resendVerification(
      auth: AuthContext,
      userId: string,
      meta: RequestMeta,
    ): Promise<StudentEmailActionResponse> {
      const id = await requireStudent(userId);
      return { emailSent: await authService.adminResendVerification(id, auth.user.id, meta) };
    },
  };
}

export type StudentService = ReturnType<typeof createStudentService>;
