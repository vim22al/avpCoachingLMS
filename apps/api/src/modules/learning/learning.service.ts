import {
  DEFAULT_COMPLETION_THRESHOLD_PERCENT,
  type CompleteLessonResponse,
  type DashboardResponse,
  type LearnCourse,
  type LearnLesson,
  type LessonProgressRequest,
  type LessonProgressResponse,
  type LessonProgressSummary,
  type MyCourse,
  type RecentLesson,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import type { StorageProvider } from '../../providers/storage/index.js';
import { AppError } from '../../utils/app-error.js';
import type { Db } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { isUniqueViolation, notFound } from '../courses/course-helpers.js';
import { thumbnailFields } from '../courses/course-media.js';
import { visibleLessonWhere } from '../courses/course-projection.js';
import { effectiveStatus, selfEnrollmentBlock } from '../enrollments/enrollment-rules.js';
import { latestEnrollment, toStudentEnrollment } from '../enrollments/enrollments.service.js';
import type { MyOrdersService } from '../orders/my-orders.service.js';
import { isFeatureEnabled } from '../settings/feature-flags.js';
import type { SupportService } from '../support/support.service.js';
import {
  assertCanAccessLesson,
  getCourseAccess,
  lessonForAccessSelect,
  lessonNotFound,
  type Viewer,
} from './access.service.js';
import {
  creditProgress,
  DEFAULT_CREDIT_RULES,
  progressPercent,
  watchedPercent,
} from './progress-crediting.js';

// The student side of learning (docs/API.md §5, PRD §4.7–4.8). Lesson access always goes
// through `assertCanAccessLesson` (the single access rule). Nothing here accepts a user id:
// every query is scoped to the session user.

export interface LearningServiceDeps {
  prisma: PrismaClient;
  storage: StorageProvider;
  myOrders: MyOrdersService;
  support: SupportService;
  /**
   * Called after a lesson becomes complete (watched to the threshold or marked complete), e.g.
   * to issue a certificate. Failures are the hook's own business: it must not throw.
   */
  onLessonCompleted?: (userId: string, courseId: string) => Promise<void>;
}

/** SiteSetting 'learning.completionThresholdPercent' (integer 50–100), default 90 (PRD A9). */
export const COMPLETION_THRESHOLD_SETTING_KEY = 'learning.completionThresholdPercent';

export async function getCompletionThreshold(db: Db): Promise<number> {
  const setting = await db.siteSetting.findUnique({
    where: { key: COMPLETION_THRESHOLD_SETTING_KEY },
    select: { value: true },
  });
  const value = setting?.value;
  return typeof value === 'number' && Number.isInteger(value) && value >= 50 && value <= 100
    ? value
    : DEFAULT_COMPLETION_THRESHOLD_PERCENT;
}

const RECENT_LESSONS = 5;
const RECENT_PURCHASES = 3;

const courseRefSelect = {
  id: true,
  slug: true,
  title: true,
  status: true,
  thumbnailKey: true,
} as const satisfies Prisma.CourseSelect;

/** Admins may open any live lesson or course read-only ("preview as student", PRD §4.4). */
const isAdmin = (viewer: Viewer) => viewer.auth?.user.role === 'ADMIN';

const progressSelect = {
  lessonId: true,
  positionSeconds: true,
  furthestSeconds: true,
  watchedSeconds: true,
  lastHeartbeatAt: true,
  completed: true,
  updatedAt: true,
} as const satisfies Prisma.LessonProgressSelect;

type ProgressRow = Prisma.LessonProgressGetPayload<{ select: typeof progressSelect }>;

function toProgressSummary(
  row: Pick<ProgressRow, 'positionSeconds' | 'watchedSeconds' | 'completed'>,
  durationSeconds: number | null,
): LessonProgressSummary {
  return {
    positionSeconds: row.positionSeconds,
    completed: row.completed,
    watchedPercent: row.completed ? 100 : watchedPercent(row.watchedSeconds, durationSeconds),
  };
}

const lessonDuration = (lesson: {
  type: string;
  videoAsset: { durationSeconds: number | null } | null;
}) => (lesson.type === 'VIDEO' ? (lesson.videoAsset?.durationSeconds ?? null) : null);

/** Published lessons and completed ones per course, for the given student. */
export async function progressCounts(
  db: Db,
  userId: string,
  courseIds: string[],
): Promise<Map<string, { completed: number; total: number }>> {
  const counts = new Map(courseIds.map((id) => [id, { completed: 0, total: 0 }]));
  if (courseIds.length === 0) return counts;
  const [totals, done] = await Promise.all([
    db.lesson.groupBy({
      by: ['courseId'],
      where: { courseId: { in: courseIds }, ...visibleLessonWhere },
      _count: { _all: true },
    }),
    db.lessonProgress.findMany({
      where: {
        userId,
        completed: true,
        lesson: { courseId: { in: courseIds }, ...visibleLessonWhere },
      },
      select: { lesson: { select: { courseId: true } } },
    }),
  ]);
  for (const row of totals) {
    const entry = counts.get(row.courseId);
    if (entry) entry.total = row._count._all;
  }
  for (const row of done) {
    const entry = counts.get(row.lesson.courseId);
    if (entry) entry.completed += 1;
  }
  return counts;
}

/** Course progress = completed published lessons ÷ published lessons, computed now (PRD §4.8). */
export async function coursePercent(db: Db, userId: string, courseId: string): Promise<number> {
  const counts = (await progressCounts(db, userId, [courseId])).get(courseId);
  return counts ? progressPercent(counts.completed, counts.total) : 0;
}

/** Creates the student's progress row for a lesson unless it exists (safe under races). */
export async function ensureProgressRow(db: Db, userId: string, lessonId: string): Promise<void> {
  const existing = await db.lessonProgress.findUnique({
    where: { userId_lessonId: { userId, lessonId } },
    select: { id: true },
  });
  if (existing) return;
  try {
    await db.lessonProgress.create({ data: { userId, lessonId }, select: { id: true } });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
  }
}

const progressLessonSelect = {
  ...lessonForAccessSelect,
  type: true,
  videoAsset: { select: { durationSeconds: true } },
} as const satisfies Prisma.LessonSelect;

/** Lessons (of the given ones) that have a published quiz — only while quizzes are on. */
async function lessonsWithQuiz(db: Db, lessonIds: string[]): Promise<Set<string>> {
  if (lessonIds.length === 0 || !(await isFeatureEnabled(db, 'quizzes'))) return new Set();
  const rows = await db.quiz.findMany({
    where: { lessonId: { in: lessonIds }, isPublished: true },
    select: { lessonId: true },
  });
  return new Set(rows.map((row) => row.lessonId));
}

export function createLearningService({
  prisma,
  storage,
  myOrders,
  support,
  onLessonCompleted,
}: LearningServiceDeps) {
  /**
   * Progress writes need the lesson to be open to the student AND a current enrollment — even
   * for preview lessons, so visitors without an enrollment leave no progress rows behind.
   */
  async function lessonForProgress(auth: AuthContext, lessonId: string, now: Date) {
    const lesson = await prisma.lesson.findUnique({
      where: { id: lessonId },
      select: progressLessonSelect,
    });
    await assertCanAccessLesson(prisma, { auth, sessionRejected: false }, lesson, now);
    if (!lesson) throw lessonNotFound();
    const access = await getCourseAccess(prisma, auth.user.id, lesson.courseId, now);
    if (!access.ok) {
      throw new AppError(403, access.code, 'Enroll in this course to track your progress.');
    }
    return lesson;
  }

  /** Visible lessons of a course in curriculum order (section position, then lesson position). */
  async function orderedLessonIds(courseId: string): Promise<string[]> {
    const rows = await prisma.lesson.findMany({
      where: { courseId, ...visibleLessonWhere },
      orderBy: [{ section: { position: 'asc' } }, { position: 'asc' }],
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async function recentLessonRows(userId: string, courseIds: string[], take: number) {
    if (courseIds.length === 0) return [];
    return prisma.lessonProgress.findMany({
      where: { userId, lesson: { courseId: { in: courseIds }, ...visibleLessonWhere } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take,
      select: {
        positionSeconds: true,
        completed: true,
        updatedAt: true,
        lesson: {
          select: {
            id: true,
            title: true,
            course: { select: { id: true, slug: true, title: true } },
          },
        },
      },
    });
  }

  async function myCourses(auth: AuthContext): Promise<MyCourse[]> {
    const now = new Date();
    const userId = auth.user.id;
    const rows = await prisma.enrollment.findMany({
      where: { userId },
      orderBy: [{ enrolledAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        courseId: true,
        source: true,
        status: true,
        enrolledAt: true,
        expiresAt: true,
        course: { select: { ...courseRefSelect, allowRepurchase: true } },
      },
    });
    // One row per course: the ACTIVE enrollment, otherwise the most recent one.
    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      const seen = latest.get(row.courseId);
      if (!seen || (row.status === 'ACTIVE' && seen.status !== 'ACTIVE')) {
        latest.set(row.courseId, row);
      }
    }
    const courseIds = [...latest.keys()];
    const [counts, lastRows] = await Promise.all([
      progressCounts(prisma, userId, courseIds),
      courseIds.length === 0
        ? []
        : prisma.lessonProgress.findMany({
            where: { userId, lesson: { courseId: { in: courseIds }, ...visibleLessonWhere } },
            orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
            select: {
              updatedAt: true,
              lesson: { select: { id: true, title: true, courseId: true } },
            },
          }),
    ]);
    const lastLesson = new Map<string, MyCourse['lastLesson']>();
    for (const row of lastRows) {
      if (!lastLesson.has(row.lesson.courseId)) {
        lastLesson.set(row.lesson.courseId, {
          id: row.lesson.id,
          title: row.lesson.title,
          lastWatchedAt: row.updatedAt.toISOString(),
        });
      }
    }
    return [...latest.values()].map((row) => {
      const count = counts.get(row.courseId) ?? { completed: 0, total: 0 };
      const status = effectiveStatus(row, now);
      return {
        course: {
          id: row.course.id,
          slug: row.course.slug,
          title: row.course.title,
          status: row.course.status,
          ...thumbnailFields(storage, row.course.thumbnailKey),
        },
        enrollment: toStudentEnrollment(row, now),
        canAccess: status === 'ACTIVE' && row.course.status !== 'DRAFT',
        canRepurchase:
          row.course.status === 'PUBLISHED' && selfEnrollmentBlock(row, row.course, now) === null,
        progressPercent: progressPercent(count.completed, count.total),
        completedLessons: count.completed,
        totalLessons: count.total,
        lastLesson: lastLesson.get(row.courseId) ?? null,
      };
    });
  }

  return {
    /** GET /me/courses — the latest enrollment per course, newest first. */
    myCourses,

    /** GET /me/dashboard */
    async dashboard(auth: AuthContext): Promise<DashboardResponse> {
      const courses = await myCourses(auth);
      const active = courses.filter((course) => course.canAccess);
      const completedCourses = active.filter(
        (course) => course.totalLessons > 0 && course.completedLessons >= course.totalLessons,
      ).length;
      const byId = new Map(active.map((course) => [course.course.id, course]));
      const [recent, recentPurchases, openTickets] = await Promise.all([
        recentLessonRows(auth.user.id, [...byId.keys()], RECENT_LESSONS),
        myOrders.recentPurchases(auth.user.id, RECENT_PURCHASES),
        support.openCount(auth.user.id),
      ]);
      const recentLessons: RecentLesson[] = recent.map((row) => ({
        lessonId: row.lesson.id,
        lessonTitle: row.lesson.title,
        courseId: row.lesson.course.id,
        courseTitle: row.lesson.course.title,
        positionSeconds: row.positionSeconds,
        completed: row.completed,
        lastWatchedAt: row.updatedAt.toISOString(),
      }));
      const first = recent[0];
      return {
        counts: {
          activeCourses: active.length,
          completedCourses,
          inProgressCourses: active.length - completedCourses,
          openTickets,
        },
        continueLearning: first
          ? {
              courseId: first.lesson.course.id,
              courseSlug: first.lesson.course.slug,
              courseTitle: first.lesson.course.title,
              lessonId: first.lesson.id,
              lessonTitle: first.lesson.title,
              positionSeconds: first.positionSeconds,
              progressPercent: byId.get(first.lesson.course.id)?.progressPercent ?? 0,
            }
          : null,
        recentLessons,
        recentPurchases,
      };
    },

    /**
     * GET /learn/courses/:courseId — published curriculum with the student's progress.
     * Enrolled students only (403 with the reason otherwise); admins get a read-only preview of
     * any course, draft included.
     */
    async course(auth: AuthContext, courseId: string): Promise<LearnCourse> {
      const now = new Date();
      const preview = isAdmin({ auth, sessionRejected: false });
      const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: {
          ...courseRefSelect,
          subtitle: true,
          sections: {
            orderBy: { position: 'asc' },
            select: {
              id: true,
              title: true,
              lessons: {
                where: visibleLessonWhere,
                orderBy: { position: 'asc' },
                select: {
                  id: true,
                  title: true,
                  type: true,
                  isPreview: true,
                  videoAsset: { select: { durationSeconds: true } },
                  _count: { select: { resources: { where: { isDownloadable: true } } } },
                },
              },
            },
          },
        },
      });
      if (!course || (course.status === 'DRAFT' && !preview)) throw notFound('Course');

      let enrollment: LearnCourse['enrollment'] = null;
      let progress = new Map<string, ProgressRow>();
      if (!preview) {
        const access = await getCourseAccess(prisma, auth.user.id, courseId, now);
        if (!access.ok) {
          throw new AppError(403, access.code, 'Enroll in this course to start learning.');
        }
        const latest = await latestEnrollment(prisma, auth.user.id, courseId);
        enrollment = latest ? toStudentEnrollment(latest, now) : null;
        const rows = await prisma.lessonProgress.findMany({
          where: { userId: auth.user.id, lesson: { courseId } },
          select: progressSelect,
        });
        progress = new Map(rows.map((row) => [row.lessonId, row]));
      }

      const withQuiz = await lessonsWithQuiz(
        prisma,
        course.sections.flatMap((section) => section.lessons.map((lesson) => lesson.id)),
      );
      const sections = course.sections
        .filter((section) => section.lessons.length > 0)
        .map((section) => ({
          id: section.id,
          title: section.title,
          lessons: section.lessons.map((lesson) => {
            const duration = lessonDuration(lesson);
            const row = progress.get(lesson.id);
            return {
              id: lesson.id,
              title: lesson.title,
              type: lesson.type,
              durationSeconds: duration,
              isPreview: lesson.isPreview,
              resourceCount: lesson._count.resources,
              progress: row ? toProgressSummary(row, duration) : null,
              hasQuiz: withQuiz.has(lesson.id),
            };
          }),
        }));
      const lessons = sections.flatMap((section) => section.lessons);
      const completedLessons = lessons.filter((lesson) => lesson.progress?.completed).length;

      // Resume: the lesson watched most recently, else the first unfinished, else the first.
      let resumeLessonId: string | null = null;
      let latestAt = 0;
      for (const lesson of lessons) {
        const at = progress.get(lesson.id)?.updatedAt.getTime() ?? 0;
        if (at > latestAt) {
          latestAt = at;
          resumeLessonId = lesson.id;
        }
      }
      resumeLessonId ??=
        lessons.find((lesson) => !lesson.progress?.completed)?.id ?? lessons[0]?.id ?? null;

      return {
        course: {
          id: course.id,
          slug: course.slug,
          title: course.title,
          subtitle: course.subtitle,
          status: course.status,
          ...thumbnailFields(storage, course.thumbnailKey),
        },
        preview,
        enrollment,
        progressPercent: progressPercent(completedLessons, lessons.length),
        completedLessons,
        totalLessons: lessons.length,
        resumeLessonId,
        sections,
      };
    },

    /**
     * GET /learn/lessons/:lessonId — `optional` access: preview lessons of published courses
     * are public; other lessons need access (401/403); admins may open any live lesson.
     */
    async lesson(viewer: Viewer, lessonId: string): Promise<LearnLesson> {
      const now = new Date();
      const lesson = await prisma.lesson.findUnique({
        where: { id: lessonId },
        select: {
          ...lessonForAccessSelect,
          sectionId: true,
          title: true,
          type: true,
          descriptionHtml: true,
          course: { select: { status: true, slug: true } },
          section: { select: { title: true } },
          videoAsset: { select: { durationSeconds: true } },
          resources: {
            where: { isDownloadable: true },
            orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
            select: {
              id: true,
              title: true,
              kind: true,
              originalFilename: true,
              mimeType: true,
              sizeBytes: true,
            },
          },
        },
      });
      if (isAdmin(viewer)) {
        if (!lesson || lesson.archivedAt !== null) throw lessonNotFound();
      } else {
        await assertCanAccessLesson(prisma, viewer, lesson, now);
      }
      if (!lesson) throw lessonNotFound();

      const ids = await orderedLessonIds(lesson.courseId);
      const index = ids.indexOf(lesson.id);
      const progressRow = viewer.auth
        ? await prisma.lessonProgress.findUnique({
            where: { userId_lessonId: { userId: viewer.auth.user.id, lessonId } },
            select: progressSelect,
          })
        : null;
      const duration = lessonDuration(lesson);
      const withQuiz = await lessonsWithQuiz(prisma, [lesson.id]);
      return {
        id: lesson.id,
        courseId: lesson.courseId,
        courseSlug: lesson.course.slug,
        sectionId: lesson.sectionId,
        sectionTitle: lesson.section.title,
        title: lesson.title,
        type: lesson.type,
        // Sanitized when saved (curriculum service); rendered only through SafeHtml.
        descriptionHtml: lesson.descriptionHtml,
        durationSeconds: duration,
        isPreview: lesson.isPreview,
        resources: lesson.resources.map((resource) => ({
          id: resource.id,
          title: resource.title,
          kind: resource.kind,
          filename: resource.originalFilename,
          mimeType: resource.mimeType,
          sizeBytes: resource.sizeBytes,
        })),
        prevLessonId: index > 0 ? (ids[index - 1] ?? null) : null,
        nextLessonId: index >= 0 ? (ids[index + 1] ?? null) : null,
        progress: progressRow ? toProgressSummary(progressRow, duration) : null,
        hasQuiz: withQuiz.has(lesson.id),
      };
    },

    /**
     * PUT /learn/lessons/:lessonId/progress (and the sendBeacon variant). Credits watch time
     * server-side (see progress-crediting.ts) under a row lock, so concurrent reports of one
     * student and lesson are applied one at a time and the ≥ 5 s throttle cannot be raced.
     */
    async reportProgress(
      auth: AuthContext,
      lessonId: string,
      report: LessonProgressRequest,
    ): Promise<LessonProgressResponse> {
      const now = new Date();
      const userId = auth.user.id;
      const lesson = await lessonForProgress(auth, lessonId, now);
      const duration = lessonDuration(lesson);
      const threshold = await getCompletionThreshold(prisma);
      await ensureProgressRow(prisma, userId, lessonId);

      const result = await runTransaction(prisma, async (tx) => {
        await tx.$queryRaw`
          SELECT id FROM lesson_progress WHERE userId = ${userId} AND lessonId = ${lessonId}
          FOR UPDATE`;
        const state = await tx.lessonProgress.findUniqueOrThrow({
          where: { userId_lessonId: { userId, lessonId } },
          select: progressSelect,
        });
        // Text lessons have nothing to credit: a report only marks the lesson as recently
        // opened (for "continue learning"), throttled like any other report.
        const outcome = creditProgress(
          lesson.type === 'VIDEO' ? state : { ...state, positionSeconds: 0 },
          lesson.type === 'VIDEO' ? report : { positionSeconds: 0, playing: false },
          duration,
          now,
          { ...DEFAULT_CREDIT_RULES, completionThresholdPercent: threshold },
        );
        if (!outcome.recorded) return { recorded: false as const, justCompleted: false, state };
        const next = outcome.next;
        await tx.lessonProgress.update({
          where: { userId_lessonId: { userId, lessonId } },
          data:
            lesson.type === 'VIDEO'
              ? {
                  positionSeconds: next.positionSeconds,
                  furthestSeconds: next.furthestSeconds,
                  watchedSeconds: next.watchedSeconds,
                  lastHeartbeatAt: next.lastHeartbeatAt,
                  completed: next.completed,
                  ...(outcome.justCompleted ? { completedAt: now } : {}),
                }
              : { lastHeartbeatAt: next.lastHeartbeatAt },
        });
        return {
          recorded: true as const,
          justCompleted: outcome.justCompleted,
          state: {
            ...state,
            ...(lesson.type === 'VIDEO'
              ? {
                  positionSeconds: next.positionSeconds,
                  watchedSeconds: next.watchedSeconds,
                  completed: next.completed,
                }
              : {}),
          },
        };
      });
      if (result.justCompleted) await onLessonCompleted?.(userId, lesson.courseId);
      return {
        recorded: result.recorded,
        completed: result.state.completed,
        positionSeconds: result.state.positionSeconds,
        watchedSeconds: result.state.watchedSeconds,
        courseProgressPercent: await coursePercent(prisma, userId, lesson.courseId),
      };
    },

    /**
     * POST /learn/lessons/:lessonId/complete ("Mark complete") — TEXT lessons, and VIDEO lessons
     * whose length is unknown (e.g. a YouTube video added without a duration): watch time can
     * never reach the threshold for those, so they could otherwise never be completed.
     */
    async completeTextLesson(auth: AuthContext, lessonId: string): Promise<CompleteLessonResponse> {
      const now = new Date();
      const userId = auth.user.id;
      const lesson = await lessonForProgress(auth, lessonId, now);
      if (lesson.type !== 'TEXT' && lessonDuration(lesson) !== null) {
        throw new AppError(
          409,
          'ILLEGAL_STATE',
          'Video lessons are completed automatically when watched.',
        );
      }
      await ensureProgressRow(prisma, userId, lessonId);
      // Only the first completion sets completedAt; repeating it is harmless.
      const updated = await prisma.lessonProgress.updateMany({
        where: { userId, lessonId, completed: false },
        data: { completed: true, completedAt: now, lastHeartbeatAt: now },
      });
      if (updated.count > 0) await onLessonCompleted?.(userId, lesson.courseId);
      return {
        completed: true,
        courseProgressPercent: await coursePercent(prisma, userId, lesson.courseId),
      };
    },
  };
}

export type LearningService = ReturnType<typeof createLearningService>;
