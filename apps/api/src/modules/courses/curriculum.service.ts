import type { Logger } from 'pino';
import type {
  AdminLesson,
  AdminSection,
  CreateLessonRequest,
  CreateSectionRequest,
  MoveLessonRequest,
  ReorderLessonsRequest,
  ReorderSectionsRequest,
  UpdateLessonRequest,
  UpdateSectionRequest,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import type { StorageProvider } from '../../providers/storage/index.js';
import { AppError } from '../../utils/app-error.js';
import { sanitizeRichText } from '../../utils/sanitize-html.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { isExactPermutation, lockCourseRow, notFound, validationError } from './course-helpers.js';
import {
  adminLessonSelect,
  adminSectionSelect,
  toAdminLesson,
  toAdminSection,
  visibleLessonWhere,
} from './course-projection.js';
import {
  assertNoNewPublishIssues,
  newPublishIssues,
  publishCheckLessons,
  publishRulesSelect,
} from './publish-rules.js';

export interface CurriculumServiceDeps {
  prisma: PrismaClient;
  storage: StorageProvider;
  logger: Logger;
}

type Tx = Prisma.TransactionClient;

/** Rewrites section positions to 0..n-1 in the given order (only rows that change). */
async function writeSectionPositions(tx: Tx, ids: readonly string[]): Promise<void> {
  const rows = await tx.courseSection.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, position: true },
  });
  const current = new Map(rows.map((row) => [row.id, row.position]));
  for (const [position, id] of ids.entries()) {
    if (current.get(id) !== position) {
      await tx.courseSection.update({ where: { id }, data: { position } });
    }
  }
}

/** Rewrites lesson positions to 0..n-1 within `sectionId` in the given order. */
async function writeLessonPositions(
  tx: Tx,
  sectionId: string,
  ids: readonly string[],
): Promise<void> {
  const rows = await tx.lesson.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, position: true, sectionId: true },
  });
  const current = new Map(rows.map((row) => [row.id, row]));
  for (const [position, id] of ids.entries()) {
    const row = current.get(id);
    if (row?.position !== position || row.sectionId !== sectionId) {
      await tx.lesson.update({ where: { id }, data: { position, sectionId } });
    }
  }
}

/** Ids of the section's live (not soft-deleted) lessons in their current order. */
async function liveLessonIds(tx: Tx, sectionId: string): Promise<string[]> {
  const rows = await tx.lesson.findMany({
    where: { sectionId, archivedAt: null },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

async function sectionIdsOf(tx: Tx, courseId: string): Promise<string[]> {
  const rows = await tx.courseSection.findMany({
    where: { courseId },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

/**
 * Refuses to take away the last published lesson of a PUBLISHED course, which would leave a
 * public course with an empty curriculum (unpublish the course first).
 */
async function assertNotLastPublishedLesson(
  tx: Tx,
  courseId: string,
  lessonId: string,
): Promise<void> {
  const course = await tx.course.findUniqueOrThrow({
    where: { id: courseId },
    select: { status: true },
  });
  if (course.status !== 'PUBLISHED') return;
  const others = await tx.lesson.count({
    where: { courseId, id: { not: lessonId }, ...visibleLessonWhere },
  });
  if (others === 0) {
    throw new AppError(
      409,
      'ILLEGAL_STATE',
      'This is the only published lesson of a published course. Unpublish the course first.',
    );
  }
}

/**
 * Sections and lessons of a course (docs/API.md §8, docs/PRD.md §4.5). Every write locks the
 * course row first and keeps positions contiguous (0..n-1) inside one transaction. Lessons
 * never leave their course: `Lesson.courseId` always equals its section's `courseId`.
 */
export function createCurriculumService({ prisma, storage, logger }: CurriculumServiceDeps) {
  async function curriculum(db: Tx | PrismaClient, courseId: string): Promise<AdminSection[]> {
    const rows = await db.courseSection.findMany({
      where: { courseId },
      orderBy: { position: 'asc' },
      select: adminSectionSelect,
    });
    return rows.map(toAdminSection);
  }

  async function loadSection(id: string): Promise<AdminSection> {
    const row = await prisma.courseSection.findUnique({
      where: { id },
      select: adminSectionSelect,
    });
    if (!row) throw notFound('Section');
    return toAdminSection(row);
  }

  async function loadLesson(id: string): Promise<AdminLesson> {
    const row = await prisma.lesson.findFirst({
      where: { id, archivedAt: null },
      select: adminLessonSelect,
    });
    if (!row) throw notFound('Lesson');
    return toAdminLesson(row);
  }

  /** Finds a section and locks its course (404 if either is missing). */
  async function lockSection(tx: Tx, sectionId: string) {
    const section = await tx.courseSection.findUnique({
      where: { id: sectionId },
      select: { id: true, courseId: true, title: true },
    });
    if (!section || !(await lockCourseRow(tx, section.courseId))) throw notFound('Section');
    return section;
  }

  /** Finds a live lesson and locks its course (soft-deleted lessons are 404). */
  async function lockLesson(tx: Tx, lessonId: string) {
    const lesson = await tx.lesson.findFirst({
      where: { id: lessonId, archivedAt: null },
      select: { id: true, courseId: true, sectionId: true },
    });
    if (!lesson || !(await lockCourseRow(tx, lesson.courseId))) throw notFound('Lesson');
    // Re-read under the lock: a concurrent move may have changed the section.
    const fresh = await tx.lesson.findFirst({
      where: { id: lessonId, archivedAt: null },
      select: {
        id: true,
        courseId: true,
        sectionId: true,
        type: true,
        isPublished: true,
        videoAssetId: true,
        youtubeRiskAcknowledgedAt: true,
      },
    });
    if (!fresh) throw notFound('Lesson');
    return fresh;
  }

  async function touchCourse(tx: Tx, courseId: string): Promise<void> {
    await tx.course.update({ where: { id: courseId }, data: { updatedAt: new Date() } });
  }

  return {
    async getCurriculum(courseId: string): Promise<AdminSection[]> {
      if (!(await prisma.course.findUnique({ where: { id: courseId }, select: { id: true } }))) {
        throw notFound('Course');
      }
      return curriculum(prisma, courseId);
    },

    getLesson: loadLesson,

    async createSection(
      auth: AuthContext,
      courseId: string,
      input: CreateSectionRequest,
      meta: RequestMeta,
    ): Promise<AdminSection> {
      const id = await runTransaction(prisma, async (tx) => {
        if (!(await lockCourseRow(tx, courseId))) throw notFound('Course');
        const position = await tx.courseSection.count({ where: { courseId } });
        const section = await tx.courseSection.create({
          data: { courseId, title: input.title, position },
          select: { id: true },
        });
        await touchCourse(tx, courseId);
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'section.create',
          entityType: 'CourseSection',
          entityId: section.id,
          metadata: { courseId },
          meta,
        });
        return section.id;
      });
      return loadSection(id);
    },

    async updateSection(
      auth: AuthContext,
      sectionId: string,
      input: UpdateSectionRequest,
      meta: RequestMeta,
    ): Promise<AdminSection> {
      await runTransaction(prisma, async (tx) => {
        const section = await lockSection(tx, sectionId);
        await tx.courseSection.update({ where: { id: sectionId }, data: { title: input.title } });
        await touchCourse(tx, section.courseId);
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'section.update',
          entityType: 'CourseSection',
          entityId: sectionId,
          metadata: { courseId: section.courseId },
          meta,
        });
      });
      return loadSection(sectionId);
    },

    /**
     * Deletes a section with no lessons → 409 SECTION_NOT_EMPTY otherwise. Soft-deleted lessons
     * (kept for students' progress) still belong to the section, so they also block deletion.
     */
    async deleteSection(auth: AuthContext, sectionId: string, meta: RequestMeta): Promise<void> {
      await runTransaction(prisma, async (tx) => {
        const section = await lockSection(tx, sectionId);
        const lessons = await tx.lesson.count({ where: { sectionId } });
        if (lessons > 0) {
          const live = await tx.lesson.count({ where: { sectionId, archivedAt: null } });
          throw new AppError(
            409,
            'SECTION_NOT_EMPTY',
            live > 0
              ? 'Delete or move this section’s lessons first.'
              : 'This section still holds removed lessons that students have progress on, so it cannot be deleted.',
          );
        }
        await tx.courseSection.delete({ where: { id: sectionId } });
        await writeSectionPositions(tx, await sectionIdsOf(tx, section.courseId));
        await touchCourse(tx, section.courseId);
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'section.delete',
          entityType: 'CourseSection',
          entityId: sectionId,
          metadata: { courseId: section.courseId, title: section.title },
          meta,
        });
      });
    },

    /** The body must list exactly this course's sections; positions become 0..n-1. */
    async reorderSections(
      auth: AuthContext,
      courseId: string,
      input: ReorderSectionsRequest,
      meta: RequestMeta,
    ): Promise<AdminSection[]> {
      return runTransaction(prisma, async (tx) => {
        if (!(await lockCourseRow(tx, courseId))) throw notFound('Course');
        if (!isExactPermutation(input.sectionIds, await sectionIdsOf(tx, courseId))) {
          throw validationError('sectionIds', 'List every section of this course exactly once');
        }
        await writeSectionPositions(tx, input.sectionIds);
        await touchCourse(tx, courseId);
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'section.reorder',
          entityType: 'Course',
          entityId: courseId,
          meta,
        });
        return curriculum(tx, courseId);
      });
    },

    /** Appends a new, unpublished lesson to the section. */
    async createLesson(
      auth: AuthContext,
      sectionId: string,
      input: CreateLessonRequest,
      meta: RequestMeta,
    ): Promise<AdminLesson> {
      const id = await runTransaction(prisma, async (tx) => {
        const section = await lockSection(tx, sectionId);
        const position = (await liveLessonIds(tx, sectionId)).length;
        const lesson = await tx.lesson.create({
          data: {
            courseId: section.courseId,
            sectionId,
            title: input.title,
            type: input.type,
            position,
            isPreview: input.isPreview ?? false,
            isPublished: false,
            descriptionHtml:
              input.descriptionHtml != null
                ? sanitizeRichText(input.descriptionHtml) || null
                : null,
          },
          select: { id: true },
        });
        await touchCourse(tx, section.courseId);
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'lesson.create',
          entityType: 'Lesson',
          entityId: lesson.id,
          metadata: { courseId: section.courseId, sectionId, type: input.type },
          meta,
        });
        return lesson.id;
      });
      return loadLesson(id);
    },

    async updateLesson(
      auth: AuthContext,
      lessonId: string,
      input: UpdateLessonRequest,
      meta: RequestMeta,
    ): Promise<AdminLesson> {
      await runTransaction(prisma, async (tx) => {
        const lesson = await lockLesson(tx, lessonId);
        const data: Prisma.LessonUncheckedUpdateInput = {};
        if (input.title !== undefined) data.title = input.title;
        if (input.isPreview !== undefined) data.isPreview = input.isPreview;
        if (input.isPublished !== undefined) data.isPublished = input.isPublished;
        if (input.descriptionHtml !== undefined) {
          data.descriptionHtml =
            input.descriptionHtml === null ? null : sanitizeRichText(input.descriptionHtml) || null;
        }

        const type = input.type ?? lesson.type;
        let videoAssetId =
          input.videoAssetId !== undefined ? input.videoAssetId : lesson.videoAssetId;
        if (input.type !== undefined) data.type = type;
        if (type === 'TEXT') {
          if (input.videoAssetId) {
            throw validationError('videoAssetId', 'Text lessons cannot have a video');
          }
          videoAssetId = null;
        }
        let provider: string | null = null;
        if (videoAssetId) {
          // FOR SHARE: a concurrent video delete (FOR UPDATE) waits, then sees this lesson.
          const [asset] = await tx.$queryRaw<{ provider: string }[]>`
            SELECT provider FROM video_assets WHERE id = ${videoAssetId} FOR SHARE`;
          if (!asset) throw validationError('videoAssetId', 'This video does not exist');
          provider = asset.provider;
        }
        if (videoAssetId !== lesson.videoAssetId) {
          data.videoAssetId = videoAssetId;
          // A new video needs its own confirmation of the YouTube warning.
          data.youtubeRiskAcknowledgedAt = null;
        }
        if (input.acknowledgeYoutubeRisk) {
          if (provider !== 'YOUTUBE') {
            throw validationError(
              'acknowledgeYoutubeRisk',
              'Only lessons with a YouTube video need this confirmation',
            );
          }
          data.youtubeRiskAcknowledgedAt = new Date();
        }
        if (input.isPublished === false && lesson.isPublished) {
          await assertNotLastPublishedLesson(tx, lesson.courseId, lesson.id);
        }

        const course = await tx.course.findUniqueOrThrow({
          where: { id: lesson.courseId },
          select: { ...publishRulesSelect, status: true },
        });
        const lessonsBefore =
          course.status === 'PUBLISHED' ? await publishCheckLessons(tx, lesson.courseId) : null;
        await tx.lesson.update({ where: { id: lessonId }, data });
        if (lessonsBefore) {
          // A published course must stay publishable: e.g. a YouTube video added to (or a lesson
          // with an unconfirmed one published in) a paid course needs the warning confirmed.
          // Throwing rolls the update back.
          assertNoNewPublishIssues(
            newPublishIssues(
              { course, lessons: lessonsBefore },
              { course, lessons: await publishCheckLessons(tx, lesson.courseId) },
              new Date(),
            ),
          );
        }
        await touchCourse(tx, lesson.courseId);
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'lesson.update',
          entityType: 'Lesson',
          entityId: lessonId,
          metadata: { courseId: lesson.courseId, fields: Object.keys(input) },
          meta,
        });
      });
      return loadLesson(lessonId);
    },

    /**
     * Deletes a lesson: hard delete when no student has progress on it, otherwise a soft
     * delete (`archivedAt`, unpublished) so progress history survives. Remaining lessons are
     * renumbered either way.
     */
    async deleteLesson(
      auth: AuthContext,
      lessonId: string,
      meta: RequestMeta,
    ): Promise<{ mode: 'deleted' | 'archived' }> {
      const { mode, files } = await runTransaction(prisma, async (tx) => {
        const lesson = await lockLesson(tx, lessonId);
        if (lesson.isPublished) await assertNotLastPublishedLesson(tx, lesson.courseId, lesson.id);
        const progress = await tx.lessonProgress.count({ where: { lessonId } });
        let removedFiles: string[] = [];
        if (progress > 0) {
          await tx.lesson.update({
            where: { id: lessonId },
            data: { archivedAt: new Date(), isPublished: false },
          });
        } else {
          const resources = await tx.lessonResource.findMany({
            where: { lessonId },
            select: { storageKey: true },
          });
          removedFiles = resources.map((resource) => resource.storageKey);
          await tx.lessonResource.deleteMany({ where: { lessonId } });
          await tx.lesson.delete({ where: { id: lessonId } });
        }
        await writeLessonPositions(tx, lesson.sectionId, await liveLessonIds(tx, lesson.sectionId));
        await touchCourse(tx, lesson.courseId);
        const result = progress > 0 ? ('archived' as const) : ('deleted' as const);
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'lesson.delete',
          entityType: 'Lesson',
          entityId: lessonId,
          metadata: { courseId: lesson.courseId, mode: result },
          meta,
        });
        return { mode: result, files: removedFiles };
      });
      await Promise.all(
        files.map((key) =>
          storage.delete(key).catch((err: unknown) => {
            logger.warn({ err, key }, 'Could not delete stored file');
          }),
        ),
      );
      return { mode };
    },

    /** The body must list exactly the section's lessons; positions become 0..n-1. */
    async reorderLessons(
      auth: AuthContext,
      sectionId: string,
      input: ReorderLessonsRequest,
      meta: RequestMeta,
    ): Promise<AdminSection[]> {
      return runTransaction(prisma, async (tx) => {
        const section = await lockSection(tx, sectionId);
        if (!isExactPermutation(input.lessonIds, await liveLessonIds(tx, sectionId))) {
          throw validationError('lessonIds', 'List every lesson of this section exactly once');
        }
        await writeLessonPositions(tx, sectionId, input.lessonIds);
        await touchCourse(tx, section.courseId);
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'lesson.reorder',
          entityType: 'CourseSection',
          entityId: sectionId,
          metadata: { courseId: section.courseId },
          meta,
        });
        return curriculum(tx, section.courseId);
      });
    },

    /**
     * Moves a lesson to `position` in another (or the same) section of the SAME course.
     * A section of a different course → 400 VALIDATION_ERROR on `targetSectionId`.
     */
    async moveLesson(
      auth: AuthContext,
      lessonId: string,
      input: MoveLessonRequest,
      meta: RequestMeta,
    ): Promise<AdminSection[]> {
      return runTransaction(prisma, async (tx) => {
        const lesson = await lockLesson(tx, lessonId);
        const target = await tx.courseSection.findUnique({
          where: { id: input.targetSectionId },
          select: { id: true, courseId: true },
        });
        if (!target) throw notFound('Section');
        if (target.courseId !== lesson.courseId) {
          throw validationError(
            'targetSectionId',
            'Lessons can only move between sections of the same course',
          );
        }
        const source = (await liveLessonIds(tx, lesson.sectionId)).filter((id) => id !== lessonId);
        const destination =
          target.id === lesson.sectionId ? source : await liveLessonIds(tx, target.id);
        const index = Math.min(input.position ?? destination.length, destination.length);
        const reordered = [...destination.slice(0, index), lessonId, ...destination.slice(index)];
        if (target.id !== lesson.sectionId) {
          await writeLessonPositions(tx, lesson.sectionId, source);
        }
        await writeLessonPositions(tx, target.id, reordered);
        await touchCourse(tx, lesson.courseId);
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'lesson.move',
          entityType: 'Lesson',
          entityId: lessonId,
          metadata: {
            courseId: lesson.courseId,
            fromSectionId: lesson.sectionId,
            toSectionId: target.id,
            position: index,
          },
          meta,
        });
        return curriculum(tx, lesson.courseId);
      });
    },
  };
}

export type CurriculumService = ReturnType<typeof createCurriculumService>;
