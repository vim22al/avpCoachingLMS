import { z } from 'zod';
import {
  ACCESS_POLICIES,
  COURSE_STATUSES,
  COURSE_VISIBILITIES,
  LESSON_TYPES,
  VIDEO_PROVIDERS,
  VIDEO_STATUSES,
} from '../constants/enums.js';
import { MIN_GATEWAY_AMOUNT_PAISE } from '../constants/limits.js';
import type { PaginationMeta } from './pagination.js';
import { paginationQuerySchema } from './pagination.js';

// Course catalogue and curriculum contracts (docs/API.md §4 and §8, docs/PRD.md §4.4–4.5).
// Lengths mirror the database columns in apps/api/prisma/schema.prisma.

export const COURSE_SLUG_MAX_LENGTH = 160;
export const CATEGORY_SLUG_MAX_LENGTH = 80;
export const COURSE_TITLE_MAX_LENGTH = 200;
export const COURSE_SUBTITLE_MAX_LENGTH = 300;
export const COURSE_SHORT_DESCRIPTION_MAX_LENGTH = 500;
/** Characters of rich-text HTML before sanitization (JSON bodies are capped at 100 KB). */
export const RICH_TEXT_MAX_LENGTH = 50_000;
export const COURSE_LIST_ITEM_MAX_LENGTH = 300;
export const COURSE_LIST_MAX_ITEMS = 20;
export const COURSE_FAQ_MAX_ITEMS = 30;
export const COURSE_FAQ_QUESTION_MAX_LENGTH = 300;
export const COURSE_FAQ_ANSWER_MAX_LENGTH = 2000;
export const SEO_TITLE_MAX_LENGTH = 70;
export const SEO_DESCRIPTION_MAX_LENGTH = 170;
export const CATEGORY_NAME_MAX_LENGTH = 80;
export const COURSE_MAX_CATEGORIES = 10;
export const SECTION_TITLE_MAX_LENGTH = 200;
export const LESSON_TITLE_MAX_LENGTH = 200;
/** ₹1 crore — far above any course price, well inside a 32-bit integer of paise. */
export const MAX_PRICE_PAISE = 1_000_000_000;
export const MAX_ACCESS_DAYS = 3650;
/** Upper bound for reorder lists (sections per course, lessons per section, categories). */
export const MAX_REORDER_IDS = 500;

// Course thumbnails (docs/ARCHITECTURE.md "Images"): re-encoded to WebP at these widths.
export const THUMBNAIL_MAX_BYTES = 5 * 1024 * 1024;
export const THUMBNAIL_WIDTHS = [320, 640, 1280] as const;
/** The width used for `thumbnailUrl`; all widths are listed in `thumbnailSrcSet`. */
export const THUMBNAIL_DEFAULT_WIDTH = 640;
export const THUMBNAIL_ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
/** Multipart field name for POST /admin/courses/:courseId/thumbnail. */
export const THUMBNAIL_FIELD_NAME = 'file';

// ─────────────── Building blocks ───────────────

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MESSAGE = 'Use lowercase letters, numbers and single hyphens (e.g. "intro-to-python")';

function slugSchema(max: number) {
  return z
    .string()
    .trim()
    .toLowerCase()
    .min(2, 'Slug must be at least 2 characters')
    .max(max, `Slug must be at most ${max} characters`)
    .regex(SLUG_PATTERN, SLUG_MESSAGE);
}

export const courseSlugSchema = slugSchema(COURSE_SLUG_MAX_LENGTH);
export const categorySlugSchema = slugSchema(CATEGORY_SLUG_MAX_LENGTH);

/** Database ids (UUIDv7). */
export const idSchema = z.uuid('Invalid id');

function requiredText(label: string, max: number) {
  return z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);
}

/** Optional plain text where an empty string (or null) clears the value. */
function clearableText(label: string, max: number) {
  return z
    .union([z.string().trim().max(max, `${label} must be at most ${max} characters`), z.null()])
    .transform((value) => (value ? value : null));
}

const richTextSchema = z
  .string()
  .max(RICH_TEXT_MAX_LENGTH, `Text must be at most ${RICH_TEXT_MAX_LENGTH} characters`);

const textListSchema = z
  .array(requiredText('Item', COURSE_LIST_ITEM_MAX_LENGTH))
  .max(COURSE_LIST_MAX_ITEMS, `At most ${COURSE_LIST_MAX_ITEMS} items`);

export const courseFaqSchema = z
  .object({
    question: requiredText('Question', COURSE_FAQ_QUESTION_MAX_LENGTH),
    answer: requiredText('Answer', COURSE_FAQ_ANSWER_MAX_LENGTH),
  })
  .strict();
export type CourseFaq = z.infer<typeof courseFaqSchema>;

/** A price: 0 (free) or at least ₹1, the smallest amount the gateway can charge. */
const paiseSchema = z
  .number('Enter an amount in paise')
  .int('Amounts are whole paise')
  .min(0, 'Amount cannot be negative')
  .max(MAX_PRICE_PAISE, 'Amount is too large')
  .refine(
    (paise) => paise === 0 || paise >= MIN_GATEWAY_AMOUNT_PAISE,
    'Enter 0 for free, or at least ₹1',
  );

function uniqueIds(label: string, max: number) {
  return z
    .array(idSchema)
    .max(max, `At most ${max} ${label}`)
    .refine((ids) => new Set(ids).size === ids.length, 'Each id may appear only once');
}

// ─────────────── Admin: categories ───────────────

export const createCategoryRequestSchema = z
  .object({
    name: requiredText('Name', CATEGORY_NAME_MAX_LENGTH),
    /** Generated from the name when omitted. */
    slug: categorySlugSchema.optional(),
  })
  .strict();
export type CreateCategoryRequest = z.infer<typeof createCategoryRequestSchema>;

export const updateCategoryRequestSchema = z
  .object({
    name: requiredText('Name', CATEGORY_NAME_MAX_LENGTH).optional(),
    slug: categorySlugSchema.optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: 'Nothing to update' });
export type UpdateCategoryRequest = z.infer<typeof updateCategoryRequestSchema>;

/** PUT /admin/categories/order — every category id, exactly once, in the new order. */
export const reorderCategoriesRequestSchema = z
  .object({ categoryIds: uniqueIds('categories', MAX_REORDER_IDS) })
  .strict();
export type ReorderCategoriesRequest = z.infer<typeof reorderCategoriesRequestSchema>;

// ─────────────── Admin: courses ───────────────

/** Every editable course field. PATCH sends any subset; POST requires `title`. */
const courseFieldsShape = {
  title: requiredText('Title', COURSE_TITLE_MAX_LENGTH),
  slug: courseSlugSchema,
  subtitle: clearableText('Subtitle', COURSE_SUBTITLE_MAX_LENGTH),
  shortDescription: z
    .string()
    .trim()
    .max(
      COURSE_SHORT_DESCRIPTION_MAX_LENGTH,
      `Short description must be at most ${COURSE_SHORT_DESCRIPTION_MAX_LENGTH} characters`,
    ),
  /** Rich text; sanitized on the server against the allow-list in docs/SECURITY.md §6. */
  descriptionHtml: richTextSchema,
  visibility: z.enum(COURSE_VISIBILITIES),
  pricePaise: paiseSchema,
  /** Must be lower than the price; null removes the sale. */
  salePricePaise: paiseSchema.nullable(),
  accessPolicy: z.enum(ACCESS_POLICIES),
  /** Required for DAYS_AFTER_ENROLLMENT; cleared automatically for other policies. */
  accessDays: z.number().int().min(1).max(MAX_ACCESS_DAYS).nullable(),
  /** ISO-8601 instant; required for FIXED_DATE and must be in the future when publishing. */
  accessEndsAt: z.iso.datetime({ offset: true }).nullable(),
  allowRepurchase: z.boolean(),
  learningOutcomes: textListSchema,
  requirements: textListSchema,
  targetAudience: textListSchema,
  faqs: z.array(courseFaqSchema).max(COURSE_FAQ_MAX_ITEMS, `At most ${COURSE_FAQ_MAX_ITEMS} FAQs`),
  seoTitle: clearableText('SEO title', SEO_TITLE_MAX_LENGTH),
  seoDescription: clearableText('SEO description', SEO_DESCRIPTION_MAX_LENGTH),
  /** Replaces the course's categories. */
  categoryIds: uniqueIds('categories', COURSE_MAX_CATEGORIES),
};

function salePriceBelowPrice(
  body: { pricePaise?: number; salePricePaise?: number | null },
  ctx: z.RefinementCtx,
): void {
  if (
    body.pricePaise !== undefined &&
    body.salePricePaise !== undefined &&
    body.salePricePaise !== null &&
    body.salePricePaise >= body.pricePaise
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['salePricePaise'],
      message: 'Sale price must be lower than the price',
    });
  }
}

/** POST /admin/courses — creates a DRAFT. The slug is generated from the title when omitted. */
export const createCourseRequestSchema = z
  .object(courseFieldsShape)
  .partial()
  .required({ title: true })
  .strict()
  .superRefine(salePriceBelowPrice);
export type CreateCourseRequest = z.infer<typeof createCourseRequestSchema>;
export type CreateCourseInput = z.input<typeof createCourseRequestSchema>;

/** PATCH /admin/courses/:courseId. Rules that involve stored values are checked on the server. */
export const updateCourseRequestSchema = z
  .object(courseFieldsShape)
  .partial()
  .strict()
  .superRefine((body, ctx) => {
    if (Object.keys(body).length === 0) {
      ctx.addIssue({ code: 'custom', message: 'Nothing to update' });
    }
    salePriceBelowPrice(body, ctx);
  });
export type UpdateCourseRequest = z.infer<typeof updateCourseRequestSchema>;
export type UpdateCourseInput = z.input<typeof updateCourseRequestSchema>;

export const ADMIN_COURSE_SORTS = [
  'createdAt',
  '-createdAt',
  'updatedAt',
  '-updatedAt',
  'publishedAt',
  '-publishedAt',
  'title',
  '-title',
  'price',
  '-price',
] as const;
export type AdminCourseSort = (typeof ADMIN_COURSE_SORTS)[number];

const searchQuerySchema = z
  .string()
  .trim()
  .max(100, 'Search must be at most 100 characters')
  .optional()
  .transform((value) => value || undefined);

/** GET /admin/courses query string. */
export const adminCourseListQuerySchema = paginationQuerySchema
  .extend({
    q: searchQuerySchema,
    status: z.enum(COURSE_STATUSES).optional(),
    visibility: z.enum(COURSE_VISIBILITIES).optional(),
    categoryId: idSchema.optional(),
    sort: z.enum(ADMIN_COURSE_SORTS).default('-updatedAt'),
  })
  .strict();
export type AdminCourseListQuery = z.infer<typeof adminCourseListQuerySchema>;

// ─────────────── Admin: sections & lessons ───────────────

export const createSectionRequestSchema = z
  .object({ title: requiredText('Title', SECTION_TITLE_MAX_LENGTH) })
  .strict();
export type CreateSectionRequest = z.infer<typeof createSectionRequestSchema>;

export const updateSectionRequestSchema = createSectionRequestSchema;
export type UpdateSectionRequest = z.infer<typeof updateSectionRequestSchema>;

/** PUT /admin/courses/:courseId/sections/order — exactly this course's sections, in order. */
export const reorderSectionsRequestSchema = z
  .object({ sectionIds: uniqueIds('sections', MAX_REORDER_IDS) })
  .strict();
export type ReorderSectionsRequest = z.infer<typeof reorderSectionsRequestSchema>;

export const createLessonRequestSchema = z
  .object({
    title: requiredText('Title', LESSON_TITLE_MAX_LENGTH),
    type: z.enum(LESSON_TYPES),
    isPreview: z.boolean().optional(),
    descriptionHtml: richTextSchema.nullable().optional(),
  })
  .strict();
export type CreateLessonRequest = z.infer<typeof createLessonRequestSchema>;

export const updateLessonRequestSchema = z
  .object({
    title: requiredText('Title', LESSON_TITLE_MAX_LENGTH),
    type: z.enum(LESSON_TYPES),
    descriptionHtml: richTextSchema.nullable(),
    isPreview: z.boolean(),
    isPublished: z.boolean(),
    /** A VideoAsset id (Phase 6 creates them); null detaches the video. */
    videoAssetId: idSchema.nullable(),
    /** Confirms the "YouTube is not private" warning for this lesson's current video. */
    acknowledgeYoutubeRisk: z.literal(true),
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: 'Nothing to update' });
export type UpdateLessonRequest = z.infer<typeof updateLessonRequestSchema>;

/** PUT /admin/sections/:sectionId/lessons/order — exactly this section's lessons, in order. */
export const reorderLessonsRequestSchema = z
  .object({ lessonIds: uniqueIds('lessons', MAX_REORDER_IDS) })
  .strict();
export type ReorderLessonsRequest = z.infer<typeof reorderLessonsRequestSchema>;

/** POST /admin/lessons/:lessonId/move — to another section of the same course. */
export const moveLessonRequestSchema = z
  .object({
    targetSectionId: idSchema,
    /** 0-based index in the target section; omitted or past the end appends. */
    position: z.number().int().min(0).optional(),
  })
  .strict();
export type MoveLessonRequest = z.infer<typeof moveLessonRequestSchema>;

// ─────────────── Public query (docs/API.md §4) ───────────────

export const PUBLIC_COURSE_SORTS = ['newest', 'price', '-price', 'popular'] as const;
export type PublicCourseSort = (typeof PUBLIC_COURSE_SORTS)[number];

/** GET /courses query string. `category` is a category slug. */
export const publicCourseListQuerySchema = paginationQuerySchema
  .extend({
    q: searchQuerySchema,
    category: categorySlugSchema.optional(),
    sort: z.enum(PUBLIC_COURSE_SORTS).default('newest'),
  })
  .strict();
export type PublicCourseListQuery = z.infer<typeof publicCourseListQuerySchema>;

// ─────────────── Responses (wrapped in the `{ data }` envelope) ───────────────
// Dates are ISO-8601 strings. Money is integer paise + `currency`.

/** GET /categories item; also embedded in course cards. */
export const publicCategorySchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
});
export type PublicCategory = z.infer<typeof publicCategorySchema>;

/** GET /admin/categories item. */
export const adminCategorySchema = publicCategorySchema.extend({
  position: z.number().int(),
  courseCount: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminCategory = z.infer<typeof adminCategorySchema>;

/**
 * Thumbnail fields shared by every course projection. `thumbnailUrl` is the 640px WebP;
 * `thumbnailSrcSet` is ready for `<img srcset>` ("<url> 320w, <url> 640w, <url> 1280w").
 */
const thumbnailFields = {
  thumbnailUrl: z.string().nullable(),
  thumbnailSrcSet: z.string().nullable(),
};

/** GET /courses item: card fields only. Counts cover published lessons. */
export const publicCourseCardSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  shortDescription: z.string(),
  ...thumbnailFields,
  pricePaise: z.number().int(),
  salePricePaise: z.number().int().nullable(),
  currency: z.string(),
  lessonCount: z.number().int(),
  totalDurationSeconds: z.number().int(),
  categories: z.array(publicCategorySchema),
});
export type PublicCourseCard = z.infer<typeof publicCourseCardSchema>;

/** A lesson in the public curriculum. Never carries video ids, URLs or resource keys. */
export const publicCurriculumLessonSchema = z.object({
  id: z.string(),
  title: z.string(),
  type: z.enum(LESSON_TYPES),
  durationSeconds: z.number().int().nullable(),
  isPreview: z.boolean(),
});
export type PublicCurriculumLesson = z.infer<typeof publicCurriculumLessonSchema>;

export const publicCurriculumSectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  lessons: z.array(publicCurriculumLessonSchema),
});
export type PublicCurriculumSection = z.infer<typeof publicCurriculumSectionSchema>;

/** GET /courses/:slug (PUBLISHED only; published lessons only). */
export const publicCourseDetailSchema = publicCourseCardSchema.extend({
  subtitle: z.string().nullable(),
  /** Server-sanitized HTML — render only through the SafeHtml component. */
  descriptionHtml: z.string(),
  learningOutcomes: z.array(z.string()),
  requirements: z.array(z.string()),
  targetAudience: z.array(z.string()),
  faqs: z.array(courseFaqSchema),
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
  accessPolicy: z.enum(ACCESS_POLICIES),
  accessDays: z.number().int().nullable(),
  accessEndsAt: z.string().nullable(),
  publishedAt: z.string().nullable(),
  sections: z.array(publicCurriculumSectionSchema),
});
export type PublicCourseDetail = z.infer<typeof publicCourseDetailSchema>;

/** Admin-only summary of a lesson's video (never the provider's video id). */
export const adminLessonVideoSchema = z.object({
  id: z.string(),
  title: z.string(),
  provider: z.enum(VIDEO_PROVIDERS),
  status: z.enum(VIDEO_STATUSES),
  durationSeconds: z.number().int().nullable(),
});
export type AdminLessonVideo = z.infer<typeof adminLessonVideoSchema>;

/** A lesson as the curriculum builder sees it (soft-deleted lessons are never listed). */
export const adminLessonSchema = z.object({
  id: z.string(),
  courseId: z.string(),
  sectionId: z.string(),
  title: z.string(),
  type: z.enum(LESSON_TYPES),
  position: z.number().int(),
  isPreview: z.boolean(),
  isPublished: z.boolean(),
  /** Sanitized HTML or null. */
  descriptionHtml: z.string().nullable(),
  /** From the attached video; null for text lessons or videos without a known length. */
  durationSeconds: z.number().int().nullable(),
  video: adminLessonVideoSchema.nullable(),
  youtubeRiskAcknowledgedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminLesson = z.infer<typeof adminLessonSchema>;

export const adminSectionSchema = z.object({
  id: z.string(),
  courseId: z.string(),
  title: z.string(),
  position: z.number().int(),
  lessons: z.array(adminLessonSchema),
});
export type AdminSection = z.infer<typeof adminSectionSchema>;

/** GET /admin/courses item. */
export const adminCourseListItemSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  status: z.enum(COURSE_STATUSES),
  visibility: z.enum(COURSE_VISIBILITIES),
  ...thumbnailFields,
  pricePaise: z.number().int(),
  salePricePaise: z.number().int().nullable(),
  currency: z.string(),
  /** Published lessons (what students will see). */
  lessonCount: z.number().int(),
  sectionCount: z.number().int(),
  categories: z.array(publicCategorySchema),
  publishedAt: z.string().nullable(),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminCourseListItem = z.infer<typeof adminCourseListItemSchema>;

/** GET/PATCH /admin/courses/:courseId and every course mutation. */
export const adminCourseDetailSchema = adminCourseListItemSchema.extend({
  subtitle: z.string().nullable(),
  shortDescription: z.string(),
  descriptionHtml: z.string(),
  accessPolicy: z.enum(ACCESS_POLICIES),
  accessDays: z.number().int().nullable(),
  accessEndsAt: z.string().nullable(),
  allowRepurchase: z.boolean(),
  learningOutcomes: z.array(z.string()),
  requirements: z.array(z.string()),
  targetAudience: z.array(z.string()),
  faqs: z.array(courseFaqSchema),
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
  totalDurationSeconds: z.number().int(),
  /** Unmet publish rules right now (same shape as the 409 details); empty when publishable. */
  publishIssues: z.array(z.object({ path: z.string(), message: z.string() })),
  sections: z.array(adminSectionSchema),
});
export type AdminCourseDetail = z.infer<typeof adminCourseDetailSchema>;

/** A paginated list response: `{ data: [...], meta }`. */
export interface PaginatedResponse<T> {
  data: T[];
  meta: PaginationMeta;
}
