import type { Logger } from 'pino';
import {
  COURSE_SLUG_MAX_LENGTH,
  THUMBNAIL_WIDTHS,
  buildPaginationMeta,
  type AdminCourseDetail,
  type AdminCourseListItem,
  type AdminCourseListQuery,
  type AdminCourseSort,
  type CreateCourseRequest,
  type PaginatedResponse,
  type UpdateCourseRequest,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import type { StorageProvider } from '../../providers/storage/index.js';
import { AppError } from '../../utils/app-error.js';
import { assertAcceptedImage, renderWebpVariants, type UploadedFile } from '../../utils/image.js';
import { sanitizeRichText } from '../../utils/sanitize-html.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import {
  firstFreeSlug,
  isUniqueViolation,
  lockCourseRow,
  notFound,
  slugify,
  validationError,
} from './course-helpers.js';
import { newThumbnailBaseKey, thumbnailVariantKey, thumbnailVariantKeys } from './course-media.js';
import {
  adminCourseDetailSelect,
  adminCourseListSelect,
  toAdminCourseDetail,
  toAdminCourseListItem,
  type AdminCourseDetailRow,
} from './course-projection.js';
import {
  assertNoNewPublishIssues,
  newPublishIssues,
  publishCheckLessons,
  publishIssues,
  publishRulesSelect as rulesSelect,
  type PublishCheckCourse,
} from './publish-rules.js';

export interface CourseServiceDeps {
  prisma: PrismaClient;
  storage: StorageProvider;
  logger: Logger;
}

const SORT_ORDER: Record<AdminCourseSort, Prisma.CourseOrderByWithRelationInput> = {
  createdAt: { createdAt: 'asc' },
  '-createdAt': { createdAt: 'desc' },
  updatedAt: { updatedAt: 'asc' },
  '-updatedAt': { updatedAt: 'desc' },
  publishedAt: { publishedAt: 'asc' },
  '-publishedAt': { publishedAt: 'desc' },
  title: { title: 'asc' },
  '-title': { title: 'desc' },
  price: { pricePaise: 'asc' },
  '-price': { pricePaise: 'desc' },
};

/** The stored values the cross-field rules look at (before or after an edit). */
type CourseRules = PublishCheckCourse;

const NEW_COURSE_RULES: Omit<CourseRules, 'title' | 'slug'> = {
  shortDescription: '',
  pricePaise: 0,
  salePricePaise: null,
  accessPolicy: 'LIFETIME',
  accessDays: null,
  accessEndsAt: null,
};

const slugTaken = () =>
  new AppError(409, 'CONFLICT', 'Another course already uses this slug.', [
    { path: 'slug', message: 'This slug is already in use' },
  ]);

/** Scalar columns written by create/update (categories are handled separately). */
type CourseScalarData = Omit<
  Prisma.CourseUncheckedUpdateInput,
  'id' | 'categories' | 'sections' | 'lessons'
>;

/**
 * Applies an edit to the current rule values: clears access fields the policy does not use and
 * checks the rules that span fields (sale < price, policy needs its value). Returns the column
 * values to write and the resulting rule values.
 */
function resolveCourseFields(
  current: CourseRules,
  input: UpdateCourseRequest,
): { data: CourseScalarData; next: CourseRules } {
  const data: CourseScalarData = {};
  if (input.title !== undefined) data.title = input.title;
  if (input.slug !== undefined) data.slug = input.slug;
  if (input.subtitle !== undefined) data.subtitle = input.subtitle;
  if (input.shortDescription !== undefined) data.shortDescription = input.shortDescription;
  if (input.descriptionHtml !== undefined) {
    data.descriptionHtml = sanitizeRichText(input.descriptionHtml);
  }
  if (input.visibility !== undefined) data.visibility = input.visibility;
  if (input.allowRepurchase !== undefined) data.allowRepurchase = input.allowRepurchase;
  if (input.learningOutcomes !== undefined) data.learningOutcomes = input.learningOutcomes;
  if (input.requirements !== undefined) data.requirements = input.requirements;
  if (input.targetAudience !== undefined) data.targetAudience = input.targetAudience;
  if (input.faqs !== undefined) data.faqs = input.faqs;
  if (input.seoTitle !== undefined) data.seoTitle = input.seoTitle;
  if (input.seoDescription !== undefined) data.seoDescription = input.seoDescription;

  const pricePaise = input.pricePaise ?? current.pricePaise;
  const salePricePaise =
    input.salePricePaise !== undefined ? input.salePricePaise : current.salePricePaise;
  if (salePricePaise !== null && salePricePaise >= pricePaise) {
    throw validationError(
      'salePricePaise',
      pricePaise === 0
        ? 'A free course cannot have a sale price'
        : 'Sale price must be lower than the price',
    );
  }
  if (input.pricePaise !== undefined) data.pricePaise = pricePaise;
  if (input.salePricePaise !== undefined) data.salePricePaise = salePricePaise;

  const accessPolicy = input.accessPolicy ?? current.accessPolicy;
  let accessDays = input.accessDays !== undefined ? input.accessDays : current.accessDays;
  let accessEndsAt =
    input.accessEndsAt !== undefined
      ? input.accessEndsAt === null
        ? null
        : new Date(input.accessEndsAt)
      : current.accessEndsAt;
  if (accessPolicy !== 'DAYS_AFTER_ENROLLMENT') accessDays = null;
  if (accessPolicy !== 'FIXED_DATE') accessEndsAt = null;
  if (accessPolicy === 'DAYS_AFTER_ENROLLMENT' && accessDays === null) {
    throw validationError('accessDays', 'Set how many days of access students get');
  }
  if (accessPolicy === 'FIXED_DATE' && accessEndsAt === null) {
    throw validationError('accessEndsAt', 'Set the date access ends');
  }
  if (
    input.accessPolicy !== undefined ||
    input.accessDays !== undefined ||
    input.accessEndsAt !== undefined
  ) {
    data.accessPolicy = accessPolicy;
    data.accessDays = accessDays;
    data.accessEndsAt = accessEndsAt;
  }

  return {
    data,
    next: {
      title: input.title ?? current.title,
      slug: input.slug ?? current.slug,
      shortDescription: input.shortDescription ?? current.shortDescription,
      pricePaise,
      salePricePaise,
      accessPolicy,
      accessDays,
      accessEndsAt,
    },
  };
}

function issuesOfDetail(row: AdminCourseDetailRow, now: Date) {
  const lessons = row.sections.flatMap((section) =>
    section.lessons.map((lesson) => ({
      isPublished: lesson.isPublished,
      archivedAt: null,
      youtubeRiskAcknowledgedAt: lesson.youtubeRiskAcknowledgedAt,
      videoProvider: lesson.videoAsset?.provider ?? null,
    })),
  );
  return publishIssues(row, lessons, now);
}

/** Checks categories exist and replaces the course's category assignments. */
async function replaceCategories(
  tx: Prisma.TransactionClient,
  courseId: string,
  categoryIds: string[],
): Promise<void> {
  const found = await tx.courseCategory.count({ where: { id: { in: categoryIds } } });
  if (found !== categoryIds.length) {
    throw validationError('categoryIds', 'One or more categories do not exist');
  }
  await tx.courseCategoryAssignment.deleteMany({ where: { courseId } });
  if (categoryIds.length > 0) {
    await tx.courseCategoryAssignment.createMany({
      data: categoryIds.map((categoryId) => ({ courseId, categoryId })),
    });
  }
}

/** Admin course management (docs/API.md §8 "Courses & curriculum"). */
export function createCourseService({ prisma, storage, logger }: CourseServiceDeps) {
  async function loadDetail(id: string): Promise<AdminCourseDetail> {
    const row = await prisma.course.findUnique({ where: { id }, select: adminCourseDetailSelect });
    if (!row) throw notFound('Course');
    return toAdminCourseDetail(storage, row, issuesOfDetail(row, new Date()));
  }

  /** Deletes stored files after the database no longer points at them; failures only log. */
  async function deleteFiles(keys: string[]): Promise<void> {
    await Promise.all(
      keys.map((key) =>
        storage.delete(key).catch((err: unknown) => {
          logger.warn({ err, key }, 'Could not delete stored file');
        }),
      ),
    );
  }

  /** Locks the course and moves it between statuses; `apply` returns the new column values. */
  async function transition(
    auth: AuthContext,
    id: string,
    action: string,
    meta: RequestMeta,
    apply: (
      tx: Prisma.TransactionClient,
      course: { status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED'; publishedAt: Date | null },
    ) => Promise<Prisma.CourseUpdateInput>,
  ): Promise<AdminCourseDetail> {
    await runTransaction(prisma, async (tx) => {
      if (!(await lockCourseRow(tx, id))) throw notFound('Course');
      const course = await tx.course.findUniqueOrThrow({
        where: { id },
        select: { status: true, publishedAt: true },
      });
      const data = await apply(tx, course);
      await tx.course.update({ where: { id }, data });
      await recordAudit(tx, {
        actorUserId: auth.user.id,
        action,
        entityType: 'Course',
        entityId: id,
        metadata: { from: course.status, to: data.status ?? course.status },
        meta,
      });
    });
    return loadDetail(id);
  }

  const illegal = (message: string) => new AppError(409, 'ILLEGAL_STATE', message);

  return {
    async list(query: AdminCourseListQuery): Promise<PaginatedResponse<AdminCourseListItem>> {
      const where: Prisma.CourseWhereInput = {
        ...(query.status ? { status: query.status } : {}),
        ...(query.visibility ? { visibility: query.visibility } : {}),
        ...(query.categoryId ? { categories: { some: { categoryId: query.categoryId } } } : {}),
        ...(query.q
          ? { OR: [{ title: { contains: query.q } }, { slug: { contains: query.q } }] }
          : {}),
      };
      const [total, rows] = await Promise.all([
        prisma.course.count({ where }),
        prisma.course.findMany({
          where,
          select: adminCourseListSelect,
          orderBy: [SORT_ORDER[query.sort], { id: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);
      return {
        data: rows.map((row) => toAdminCourseListItem(storage, row)),
        meta: buildPaginationMeta(query, total),
      };
    },

    get: loadDetail,

    /** Creates a DRAFT. Without a slug, one is made from the title (suffixed when taken). */
    async create(
      auth: AuthContext,
      input: CreateCourseRequest,
      meta: RequestMeta,
    ): Promise<AdminCourseDetail> {
      try {
        const id = await runTransaction(prisma, async (tx) => {
          let slug = input.slug;
          if (slug === undefined) {
            const base = slugify(input.title, COURSE_SLUG_MAX_LENGTH - 4, 'course');
            const taken = await tx.course.findMany({
              where: { slug: { startsWith: base } },
              select: { slug: true },
            });
            slug = firstFreeSlug(
              base,
              taken.map((row) => row.slug),
              COURSE_SLUG_MAX_LENGTH,
            );
          } else if (await tx.course.findUnique({ where: { slug }, select: { id: true } })) {
            throw slugTaken();
          }
          const { data } = resolveCourseFields(
            { ...NEW_COURSE_RULES, title: input.title, slug },
            { ...input, slug },
          );
          const course = await tx.course.create({
            data: {
              learningOutcomes: [],
              requirements: [],
              targetAudience: [],
              faqs: [],
              shortDescription: '',
              descriptionHtml: '',
              ...(data as Partial<Prisma.CourseUncheckedCreateInput>),
              title: input.title,
              slug,
              status: 'DRAFT',
            },
            select: { id: true },
          });
          if (input.categoryIds) await replaceCategories(tx, course.id, input.categoryIds);
          await recordAudit(tx, {
            actorUserId: auth.user.id,
            action: 'course.create',
            entityType: 'Course',
            entityId: course.id,
            metadata: { slug },
            meta,
          });
          return course.id;
        });
        return await loadDetail(id);
      } catch (err) {
        if (isUniqueViolation(err)) throw slugTaken();
        throw err;
      }
    },

    /**
     * Edits any course field. An edit of a PUBLISHED course must not break the publish rules
     * (409 PUBLISH_REQUIREMENTS_NOT_MET otherwise — unpublish it first); problems the course
     * already had, such as a passed access end date, do not block unrelated edits.
     */
    async update(
      auth: AuthContext,
      id: string,
      input: UpdateCourseRequest,
      meta: RequestMeta,
    ): Promise<AdminCourseDetail> {
      try {
        await runTransaction(prisma, async (tx) => {
          if (!(await lockCourseRow(tx, id))) throw notFound('Course');
          const current = await tx.course.findUniqueOrThrow({
            where: { id },
            select: { ...rulesSelect, status: true },
          });
          const { data, next } = resolveCourseFields(current, input);
          if (input.slug !== undefined && input.slug !== current.slug) {
            const other = await tx.course.findUnique({
              where: { slug: input.slug },
              select: { id: true },
            });
            if (other && other.id !== id) throw slugTaken();
          }
          if (current.status === 'PUBLISHED') {
            // Only problems this edit introduces block it: an end date that has passed since
            // publishing must not stop a typo fix, but a new access setting must be valid.
            const lessons = await publishCheckLessons(tx, id);
            const touchesAccess =
              input.accessPolicy !== undefined ||
              input.accessDays !== undefined ||
              input.accessEndsAt !== undefined;
            assertNoNewPublishIssues(
              newPublishIssues(
                { course: current, lessons },
                { course: next, lessons },
                new Date(),
                touchesAccess ? ['accessDays', 'accessEndsAt'] : [],
              ),
            );
          }
          if (Object.keys(data).length > 0) {
            await tx.course.update({ where: { id }, data });
          }
          if (input.categoryIds) {
            await replaceCategories(tx, id, input.categoryIds);
            // Category-only edits still count as a change to the course.
            await tx.course.update({ where: { id }, data: { updatedAt: new Date() } });
          }
          await recordAudit(tx, {
            actorUserId: auth.user.id,
            action: 'course.update',
            entityType: 'Course',
            entityId: id,
            // Which fields changed, never their (possibly large) values.
            metadata: { fields: Object.keys(input) },
            meta,
          });
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw slugTaken();
        throw err;
      }
      return loadDetail(id);
    },

    /** DRAFT/ARCHIVED → PUBLISHED when every publish rule passes (409 with the reasons). */
    publish(auth: AuthContext, id: string, meta: RequestMeta): Promise<AdminCourseDetail> {
      return transition(auth, id, 'course.publish', meta, async (tx, course) => {
        if (course.status === 'PUBLISHED') throw illegal('This course is already published.');
        const rules = await tx.course.findUniqueOrThrow({ where: { id }, select: rulesSelect });
        const issues = publishIssues(rules, await publishCheckLessons(tx, id), new Date());
        if (issues.length > 0) {
          throw new AppError(
            409,
            'PUBLISH_REQUIREMENTS_NOT_MET',
            'This course cannot be published yet.',
            issues,
          );
        }
        // The first publication date is kept so "newest" ordering stays stable.
        return {
          status: 'PUBLISHED',
          publishedAt: course.publishedAt ?? new Date(),
          archivedAt: null,
        };
      });
    },

    /** PUBLISHED/ARCHIVED → DRAFT: hidden from the public site. */
    unpublish(auth: AuthContext, id: string, meta: RequestMeta): Promise<AdminCourseDetail> {
      return transition(auth, id, 'course.unpublish', meta, (_tx, course) => {
        if (course.status === 'DRAFT') throw illegal('This course is already a draft.');
        return Promise.resolve({ status: 'DRAFT', archivedAt: null });
      });
    },

    /** → ARCHIVED: hidden from the catalogue; existing students keep access (PRD §4.9). */
    archive(auth: AuthContext, id: string, meta: RequestMeta): Promise<AdminCourseDetail> {
      return transition(auth, id, 'course.archive', meta, (_tx, course) => {
        if (course.status === 'ARCHIVED') throw illegal('This course is already archived.');
        return Promise.resolve({ status: 'ARCHIVED', archivedAt: new Date() });
      });
    },

    /**
     * Hard-deletes a DRAFT course with its curriculum. Courses with orders, enrollments,
     * certificates or learning progress → 409 HAS_FINANCIAL_HISTORY (archive them instead).
     */
    async remove(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
      const filesToDelete = await runTransaction(prisma, async (tx) => {
        if (!(await lockCourseRow(tx, id))) throw notFound('Course');
        const course = await tx.course.findUniqueOrThrow({
          where: { id },
          select: {
            slug: true,
            status: true,
            thumbnailKey: true,
            _count: { select: { orderItems: true, enrollments: true, certificates: true } },
          },
        });
        const progress = await tx.lessonProgress.count({ where: { lesson: { courseId: id } } });
        const history =
          course._count.orderItems + course._count.enrollments + course._count.certificates;
        if (history + progress > 0) {
          throw new AppError(
            409,
            'HAS_FINANCIAL_HISTORY',
            'This course has orders, enrollments or student progress, so it cannot be deleted. Archive it instead.',
          );
        }
        if (course.status !== 'DRAFT') {
          throw illegal('Only draft courses can be deleted. Unpublish it first.');
        }
        const resources = await tx.lessonResource.findMany({
          where: { lesson: { courseId: id } },
          select: { storageKey: true },
        });
        await tx.lessonResource.deleteMany({ where: { lesson: { courseId: id } } });
        await tx.lesson.deleteMany({ where: { courseId: id } });
        await tx.courseSection.deleteMany({ where: { courseId: id } });
        await tx.couponCourse.deleteMany({ where: { courseId: id } });
        await tx.course.delete({ where: { id } });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'course.delete',
          entityType: 'Course',
          entityId: id,
          metadata: { slug: course.slug },
          meta,
        });
        return [
          ...resources.map((resource) => resource.storageKey),
          ...(course.thumbnailKey ? thumbnailVariantKeys(course.thumbnailKey) : []),
        ];
      });
      await deleteFiles(filesToDelete);
    },

    /**
     * Replaces the thumbnail: the upload is checked (magic bytes, name, MIME), re-encoded to WebP
     * at each width under a fresh generated key, then the old files are removed.
     */
    async setThumbnail(
      auth: AuthContext,
      id: string,
      file: UploadedFile,
      meta: RequestMeta,
    ): Promise<AdminCourseDetail> {
      if (!(await prisma.course.findUnique({ where: { id }, select: { id: true } }))) {
        throw notFound('Course');
      }
      assertAcceptedImage(file);
      const variants = await renderWebpVariants(file.buffer, THUMBNAIL_WIDTHS);
      const baseKey = newThumbnailBaseKey(id);
      const newKeys = variants.map((variant) => thumbnailVariantKey(baseKey, variant.width));
      try {
        await Promise.all(
          variants.map((variant) =>
            storage.put(thumbnailVariantKey(baseKey, variant.width), variant.body, {
              contentType: 'image/webp',
            }),
          ),
        );
        const oldKey = await runTransaction(prisma, async (tx) => {
          if (!(await lockCourseRow(tx, id))) throw notFound('Course');
          const { thumbnailKey } = await tx.course.findUniqueOrThrow({
            where: { id },
            select: { thumbnailKey: true },
          });
          await tx.course.update({ where: { id }, data: { thumbnailKey: baseKey } });
          await recordAudit(tx, {
            actorUserId: auth.user.id,
            action: 'course.thumbnail_update',
            entityType: 'Course',
            entityId: id,
            metadata: { sizeBytes: file.buffer.length },
            meta,
          });
          return thumbnailKey;
        });
        if (oldKey) await deleteFiles(thumbnailVariantKeys(oldKey));
      } catch (err) {
        await deleteFiles(newKeys);
        throw err;
      }
      return loadDetail(id);
    },

    async removeThumbnail(
      auth: AuthContext,
      id: string,
      meta: RequestMeta,
    ): Promise<AdminCourseDetail> {
      const oldKey = await runTransaction(prisma, async (tx) => {
        if (!(await lockCourseRow(tx, id))) throw notFound('Course');
        const { thumbnailKey } = await tx.course.findUniqueOrThrow({
          where: { id },
          select: { thumbnailKey: true },
        });
        if (thumbnailKey) {
          await tx.course.update({ where: { id }, data: { thumbnailKey: null } });
          await recordAudit(tx, {
            actorUserId: auth.user.id,
            action: 'course.thumbnail_delete',
            entityType: 'Course',
            entityId: id,
            meta,
          });
        }
        return thumbnailKey;
      });
      if (oldKey) await deleteFiles(thumbnailVariantKeys(oldKey));
      return loadDetail(id);
    },
  };
}

export type CourseService = ReturnType<typeof createCourseService>;
