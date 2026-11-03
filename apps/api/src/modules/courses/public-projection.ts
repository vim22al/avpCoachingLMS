import type {
  PublicCategory,
  PublicCourseCard,
  PublicCourseDetail,
  PublicCurriculumLesson,
  PublicCurriculumSection,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { StorageProvider } from '../../providers/storage/index.js';
import { thumbnailFields } from './course-media.js';
import { toIso } from './course-helpers.js';
import { jsonFaqList, jsonStringList, visibleLessonWhere } from './course-projection.js';

// Public catalogue projections (docs/API.md §4). Every select is explicit and every mapper
// copies named fields only: a Prisma row is never spread into a response, so internal columns
// (thumbnailKey, videoAssetId, providerVideoId, storage keys, draft flags …) cannot leak when
// the schema grows. The only video data read is the duration.

/** Courses anyone may open by slug: published, listed or unlisted. */
export const publicDetailWhere = {
  status: 'PUBLISHED',
} as const satisfies Prisma.CourseWhereInput;

/** Courses shown in the catalogue list and category counts: published and not unlisted. */
export const publicListWhere = {
  status: 'PUBLISHED',
  visibility: 'PUBLIC',
} as const satisfies Prisma.CourseWhereInput;

const publicLessonSelect = {
  id: true,
  title: true,
  type: true,
  isPreview: true,
  videoAsset: { select: { durationSeconds: true } },
} as const satisfies Prisma.LessonSelect;

type PublicLessonRow = Prisma.LessonGetPayload<{ select: typeof publicLessonSelect }>;

const publicCategoriesSelect = {
  categories: {
    orderBy: { category: { position: 'asc' } },
    select: { category: { select: { id: true, name: true, slug: true } } },
  },
} as const satisfies Prisma.CourseSelect;

export const publicCourseCardSelect = {
  id: true,
  slug: true,
  title: true,
  shortDescription: true,
  // Read to build the image URLs; the key itself is never returned.
  thumbnailKey: true,
  pricePaise: true,
  salePricePaise: true,
  currency: true,
  ...publicCategoriesSelect,
  // Counted lessons: published, not soft-deleted. Only their type and video length are read.
  lessons: {
    where: visibleLessonWhere,
    select: { type: true, videoAsset: { select: { durationSeconds: true } } },
  },
} as const satisfies Prisma.CourseSelect;

type PublicCourseCardRow = Prisma.CourseGetPayload<{ select: typeof publicCourseCardSelect }>;

export const publicCourseDetailSelect = {
  ...publicCourseCardSelect,
  subtitle: true,
  descriptionHtml: true,
  learningOutcomes: true,
  requirements: true,
  targetAudience: true,
  faqs: true,
  seoTitle: true,
  seoDescription: true,
  accessPolicy: true,
  accessDays: true,
  accessEndsAt: true,
  publishedAt: true,
  sections: {
    orderBy: { position: 'asc' },
    select: {
      id: true,
      title: true,
      lessons: {
        where: visibleLessonWhere,
        orderBy: { position: 'asc' },
        select: publicLessonSelect,
      },
    },
  },
} as const satisfies Prisma.CourseSelect;

type PublicCourseDetailRow = Prisma.CourseGetPayload<{ select: typeof publicCourseDetailSelect }>;

/** A lesson's length: its video's duration; text lessons and missing videos have none. */
function lessonDuration(lesson: {
  type: string;
  videoAsset: { durationSeconds: number | null } | null;
}): number | null {
  return lesson.type === 'VIDEO' ? (lesson.videoAsset?.durationSeconds ?? null) : null;
}

function toPublicCategories(row: { categories: { category: PublicCategory }[] }): PublicCategory[] {
  return row.categories.map(({ category }) => ({
    id: category.id,
    name: category.name,
    slug: category.slug,
  }));
}

function toPublicLesson(row: PublicLessonRow): PublicCurriculumLesson {
  return {
    id: row.id,
    title: row.title,
    type: row.type,
    durationSeconds: lessonDuration(row),
    isPreview: row.isPreview,
  };
}

export function toPublicCourseCard(
  storage: StorageProvider,
  row: PublicCourseCardRow,
): PublicCourseCard {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    shortDescription: row.shortDescription,
    ...thumbnailFields(storage, row.thumbnailKey),
    pricePaise: row.pricePaise,
    salePricePaise: row.salePricePaise,
    currency: row.currency,
    lessonCount: row.lessons.length,
    totalDurationSeconds: row.lessons.reduce(
      (sum, lesson) => sum + (lessonDuration(lesson) ?? 0),
      0,
    ),
    categories: toPublicCategories(row),
  };
}

export function toPublicCourseDetail(
  storage: StorageProvider,
  row: PublicCourseDetailRow,
): PublicCourseDetail {
  // Sections without a visible lesson are left out: they have nothing to show yet.
  const sections: PublicCurriculumSection[] = row.sections
    .filter((section) => section.lessons.length > 0)
    .map((section) => ({
      id: section.id,
      title: section.title,
      lessons: section.lessons.map(toPublicLesson),
    }));
  return {
    ...toPublicCourseCard(storage, row),
    subtitle: row.subtitle,
    descriptionHtml: row.descriptionHtml,
    learningOutcomes: jsonStringList(row.learningOutcomes),
    requirements: jsonStringList(row.requirements),
    targetAudience: jsonStringList(row.targetAudience),
    faqs: jsonFaqList(row.faqs),
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    accessPolicy: row.accessPolicy,
    accessDays: row.accessDays,
    accessEndsAt: toIso(row.accessEndsAt),
    publishedAt: toIso(row.publishedAt),
    sections,
  };
}
