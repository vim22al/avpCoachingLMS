import type {
  AdminCourseDetail,
  AdminCourseListItem,
  AdminLesson,
  AdminSection,
  ApiErrorDetail,
  CourseFaq,
  PublicCategory,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { StorageProvider } from '../../providers/storage/index.js';
import { thumbnailFields } from './course-media.js';
import { toIso } from './course-helpers.js';

// Prisma selections and mappers for admin course responses. Public projections (Phase 5
// catalogue) must build their own explicit selects and never reuse these: they include
// unpublished lessons and video details.

/** Lessons that count for students: published and not soft-deleted. */
export const visibleLessonWhere = {
  isPublished: true,
  archivedAt: null,
} as const satisfies Prisma.LessonWhereInput;

export const adminLessonSelect = {
  id: true,
  courseId: true,
  sectionId: true,
  title: true,
  type: true,
  position: true,
  isPreview: true,
  isPublished: true,
  descriptionHtml: true,
  youtubeRiskAcknowledgedAt: true,
  createdAt: true,
  updatedAt: true,
  // Never `providerVideoId`: the admin UI does not need it and it must not travel needlessly.
  videoAsset: {
    select: { id: true, title: true, provider: true, status: true, durationSeconds: true },
  },
} as const satisfies Prisma.LessonSelect;

export type AdminLessonRow = Prisma.LessonGetPayload<{ select: typeof adminLessonSelect }>;

export const adminSectionSelect = {
  id: true,
  courseId: true,
  title: true,
  position: true,
  lessons: {
    where: { archivedAt: null },
    orderBy: { position: 'asc' },
    select: adminLessonSelect,
  },
} as const satisfies Prisma.CourseSectionSelect;

export type AdminSectionRow = Prisma.CourseSectionGetPayload<{
  select: typeof adminSectionSelect;
}>;

const categoriesSelect = {
  categories: {
    orderBy: { category: { position: 'asc' } },
    select: { category: { select: { id: true, name: true, slug: true } } },
  },
} as const satisfies Prisma.CourseSelect;

export const adminCourseListSelect = {
  id: true,
  slug: true,
  title: true,
  status: true,
  visibility: true,
  thumbnailKey: true,
  pricePaise: true,
  salePricePaise: true,
  currency: true,
  publishedAt: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
  ...categoriesSelect,
  _count: { select: { sections: true, lessons: { where: visibleLessonWhere } } },
} as const satisfies Prisma.CourseSelect;

export type AdminCourseListRow = Prisma.CourseGetPayload<{ select: typeof adminCourseListSelect }>;

export const adminCourseDetailSelect = {
  ...adminCourseListSelect,
  subtitle: true,
  shortDescription: true,
  descriptionHtml: true,
  accessPolicy: true,
  accessDays: true,
  accessEndsAt: true,
  allowRepurchase: true,
  learningOutcomes: true,
  requirements: true,
  targetAudience: true,
  faqs: true,
  seoTitle: true,
  seoDescription: true,
  sections: { orderBy: { position: 'asc' }, select: adminSectionSelect },
} as const satisfies Prisma.CourseSelect;

export type AdminCourseDetailRow = Prisma.CourseGetPayload<{
  select: typeof adminCourseDetailSelect;
}>;

/** JSON list columns are written only through validated schemas; this guards old/odd rows. */
export function jsonStringList(value: Prisma.JsonValue): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

export function jsonFaqList(value: Prisma.JsonValue): CourseFaq[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return [];
    const { question, answer } = item as Record<string, unknown>;
    return typeof question === 'string' && typeof answer === 'string' ? [{ question, answer }] : [];
  });
}

function toCategories(row: { categories: { category: PublicCategory }[] }): PublicCategory[] {
  return row.categories.map(({ category }) => ({
    id: category.id,
    name: category.name,
    slug: category.slug,
  }));
}

export function toAdminLesson(row: AdminLessonRow): AdminLesson {
  return {
    id: row.id,
    courseId: row.courseId,
    sectionId: row.sectionId,
    title: row.title,
    type: row.type,
    position: row.position,
    isPreview: row.isPreview,
    isPublished: row.isPublished,
    descriptionHtml: row.descriptionHtml,
    durationSeconds: row.type === 'VIDEO' ? (row.videoAsset?.durationSeconds ?? null) : null,
    video: row.videoAsset
      ? {
          id: row.videoAsset.id,
          title: row.videoAsset.title,
          provider: row.videoAsset.provider,
          status: row.videoAsset.status,
          durationSeconds: row.videoAsset.durationSeconds,
        }
      : null,
    youtubeRiskAcknowledgedAt: toIso(row.youtubeRiskAcknowledgedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toAdminSection(row: AdminSectionRow): AdminSection {
  return {
    id: row.id,
    courseId: row.courseId,
    title: row.title,
    position: row.position,
    lessons: row.lessons.map(toAdminLesson),
  };
}

export function toAdminCourseListItem(
  storage: StorageProvider,
  row: AdminCourseListRow,
): AdminCourseListItem {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    status: row.status,
    visibility: row.visibility,
    ...thumbnailFields(storage, row.thumbnailKey),
    pricePaise: row.pricePaise,
    salePricePaise: row.salePricePaise,
    currency: row.currency,
    lessonCount: row._count.lessons,
    sectionCount: row._count.sections,
    categories: toCategories(row),
    publishedAt: toIso(row.publishedAt),
    archivedAt: toIso(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toAdminCourseDetail(
  storage: StorageProvider,
  row: AdminCourseDetailRow,
  publishIssues: ApiErrorDetail[],
): AdminCourseDetail {
  const sections = row.sections.map(toAdminSection);
  const totalDurationSeconds = sections
    .flatMap((section) => section.lessons)
    .filter((lesson) => lesson.isPublished)
    .reduce((sum, lesson) => sum + (lesson.durationSeconds ?? 0), 0);
  return {
    ...toAdminCourseListItem(storage, row),
    subtitle: row.subtitle,
    shortDescription: row.shortDescription,
    descriptionHtml: row.descriptionHtml,
    accessPolicy: row.accessPolicy,
    accessDays: row.accessDays,
    accessEndsAt: toIso(row.accessEndsAt),
    allowRepurchase: row.allowRepurchase,
    learningOutcomes: jsonStringList(row.learningOutcomes),
    requirements: jsonStringList(row.requirements),
    targetAudience: jsonStringList(row.targetAudience),
    faqs: jsonFaqList(row.faqs),
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    totalDurationSeconds,
    publishIssues,
    sections,
  };
}
