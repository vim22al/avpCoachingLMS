import { z } from 'zod';
import {
  ENROLLMENT_SOURCES,
  ENROLLMENT_STATUSES,
  COURSE_STATUSES,
  LESSON_TYPES,
  RESOURCE_KINDS,
} from '../constants/enums.js';
import type { PaginationMeta } from './pagination.js';
import { paginationQuerySchema } from './pagination.js';
import { idSchema } from './courses.js';
import { VIDEO_MAX_DURATION_SECONDS } from './videos.js';

// Student learning contracts (docs/API.md §5, PRD §4.7–4.9 and §4.12) and the admin
// enrollment and lesson-resource routes (API.md §8). All responses use the `{ data }` envelope.

// ─────────────── Progress (PRD §4.8) ───────────────

/** How often the player reports while playing (plus on pause, lesson change and `pagehide`). */
export const PROGRESS_HEARTBEAT_INTERVAL_SECONDS = 15;
/** Reports closer together than this (per student and lesson) are not written. */
export const PROGRESS_MIN_INTERVAL_SECONDS = 5;
/** Fastest playback speed the players offer; credited time never exceeds wall-clock × this. */
export const PROGRESS_MAX_PLAYBACK_RATE = 2;
/** Most watch time one report can add, however long ago the previous report was. */
export const PROGRESS_MAX_CREDIT_PER_REPORT_SECONDS = 300;
/** Default share of a video that must be watched to complete it (SiteSetting overrides). */
export const DEFAULT_COMPLETION_THRESHOLD_PERCENT = 90;
/**
 * Body field that carries the CSRF token in a `navigator.sendBeacon` report, which cannot set
 * headers (POST /learn/lessons/:lessonId/progress/beacon, `Content-Type: text/plain`).
 */
export const PROGRESS_BEACON_CSRF_FIELD = 'csrfToken';

/** PUT /learn/lessons/:lessonId/progress */
export const lessonProgressRequestSchema = z
  .object({
    /** The player's current position; fractions are rounded down on the server. */
    positionSeconds: z
      .number('Position must be a number')
      .min(0, 'Position cannot be negative')
      .max(VIDEO_MAX_DURATION_SECONDS, 'Position is too large'),
    playing: z.boolean(),
  })
  .strict();
export type LessonProgressRequest = z.infer<typeof lessonProgressRequestSchema>;

/** The JSON text a beacon report sends as `text/plain` (the progress body plus the token). */
export const lessonProgressBeaconSchema = lessonProgressRequestSchema.extend({
  [PROGRESS_BEACON_CSRF_FIELD]: z.string().max(200),
});
export type LessonProgressBeacon = z.infer<typeof lessonProgressBeaconSchema>;

export const lessonProgressResponseSchema = z.object({
  /** False when the report came too soon after the previous one and was not written. */
  recorded: z.boolean(),
  completed: z.boolean(),
  positionSeconds: z.number().int(),
  watchedSeconds: z.number().int(),
  courseProgressPercent: z.number().int().min(0).max(100),
});
export type LessonProgressResponse = z.infer<typeof lessonProgressResponseSchema>;

/** POST /learn/lessons/:lessonId/complete (TEXT lessons). */
export const completeLessonResponseSchema = z.object({
  completed: z.literal(true),
  courseProgressPercent: z.number().int().min(0).max(100),
});
export type CompleteLessonResponse = z.infer<typeof completeLessonResponseSchema>;

/** A student's progress in one lesson (null in responses when never opened). */
export const lessonProgressSummarySchema = z.object({
  positionSeconds: z.number().int(),
  completed: z.boolean(),
  /** watched ÷ duration, 0–100; null when the lesson has no known duration. */
  watchedPercent: z.number().int().min(0).max(100).nullable(),
});
export type LessonProgressSummary = z.infer<typeof lessonProgressSummarySchema>;

// ─────────────── Enrollment & access (PRD §4.9) ───────────────

export const ENROLLMENT_REASON_MAX_LENGTH = 255;

const reasonSchema = z
  .string()
  .trim()
  .min(3, 'Give a short reason')
  .max(ENROLLMENT_REASON_MAX_LENGTH, `At most ${ENROLLMENT_REASON_MAX_LENGTH} characters`);

/** An end date sent by the admin; null means no end date (lifetime access). */
const accessEndSchema = z.iso.datetime({ offset: true, message: 'Use an ISO date and time' });

export const studentEnrollmentSchema = z.object({
  id: z.string(),
  courseId: z.string(),
  source: z.enum(ENROLLMENT_SOURCES),
  /** ACTIVE enrollments past their end date are reported as EXPIRED. */
  status: z.enum(ENROLLMENT_STATUSES),
  enrolledAt: z.string(),
  expiresAt: z.string().nullable(),
});
export type StudentEnrollment = z.infer<typeof studentEnrollmentSchema>;

/** POST /learn/courses/:courseId/enroll-free (201). */
export const enrollFreeResponseSchema = z.object({ enrollment: studentEnrollmentSchema });
export type EnrollFreeResponse = z.infer<typeof enrollFreeResponseSchema>;

/** GET /me/courses/:courseId/access */
export const courseAccessResponseSchema = z.object({
  /** True while the student can study the course now. */
  enrolled: z.boolean(),
  /** Latest enrollment's status (ACTIVE past its end date → EXPIRED); null if never enrolled. */
  status: z.enum(ENROLLMENT_STATUSES).nullable(),
  expiresAt: z.string().nullable(),
  /**
   * Whether the student may buy / enroll now: not currently enrolled, the course is on sale,
   * and either never enrolled before or the course allows repurchase (never after a revoke).
   */
  canRepurchase: z.boolean(),
});
export type CourseAccessResponse = z.infer<typeof courseAccessResponseSchema>;

const studentCourseRefSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  status: z.enum(COURSE_STATUSES),
  thumbnailUrl: z.string().nullable(),
  thumbnailSrcSet: z.string().nullable(),
});
export type StudentCourseRef = z.infer<typeof studentCourseRefSchema>;

const lessonRefSchema = z.object({
  id: z.string(),
  title: z.string(),
  lastWatchedAt: z.string(),
});

/** One row of GET /me/courses (the latest enrollment per course). */
export const myCourseSchema = z.object({
  course: studentCourseRefSchema,
  enrollment: studentEnrollmentSchema,
  /** Enrollment current and course not withdrawn (DRAFT): the player will open. */
  canAccess: z.boolean(),
  canRepurchase: z.boolean(),
  progressPercent: z.number().int().min(0).max(100),
  completedLessons: z.number().int(),
  totalLessons: z.number().int(),
  /** The lesson the student opened most recently in this course. */
  lastLesson: lessonRefSchema.nullable(),
});
export type MyCourse = z.infer<typeof myCourseSchema>;

export const recentLessonSchema = z.object({
  lessonId: z.string(),
  lessonTitle: z.string(),
  courseId: z.string(),
  courseTitle: z.string(),
  positionSeconds: z.number().int(),
  completed: z.boolean(),
  lastWatchedAt: z.string(),
});
export type RecentLesson = z.infer<typeof recentLessonSchema>;

// ─────────────── Player (GET /learn/…) ───────────────

export const learnLessonItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  type: z.enum(LESSON_TYPES),
  durationSeconds: z.number().int().nullable(),
  isPreview: z.boolean(),
  resourceCount: z.number().int(),
  progress: lessonProgressSummarySchema.nullable(),
  /** A published quiz is attached (only while the `quizzes` feature is on). */
  hasQuiz: z.boolean().optional(),
});
export type LearnLessonItem = z.infer<typeof learnLessonItemSchema>;

export const learnSectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  lessons: z.array(learnLessonItemSchema),
});
export type LearnSection = z.infer<typeof learnSectionSchema>;

/** GET /learn/courses/:courseId — published curriculum with the student's progress. */
export const learnCourseSchema = z.object({
  course: studentCourseRefSchema.extend({ subtitle: z.string().nullable() }),
  /** True when an admin is previewing (no enrollment, nothing recorded). */
  preview: z.boolean(),
  enrollment: studentEnrollmentSchema.nullable(),
  progressPercent: z.number().int().min(0).max(100),
  completedLessons: z.number().int(),
  totalLessons: z.number().int(),
  /** Where "Continue" should open: the last lesson watched, else the first unfinished one. */
  resumeLessonId: z.string().nullable(),
  sections: z.array(learnSectionSchema),
});
export type LearnCourse = z.infer<typeof learnCourseSchema>;

export const learnResourceSchema = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.enum(RESOURCE_KINDS),
  /** Sanitized display name used for the download. */
  filename: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
});
export type LearnResource = z.infer<typeof learnResourceSchema>;

/** GET /learn/lessons/:lessonId */
export const learnLessonSchema = z.object({
  id: z.string(),
  courseId: z.string(),
  /** The course's slug, for links back to the course page. Always sent. */
  courseSlug: z.string().optional(),
  sectionId: z.string(),
  sectionTitle: z.string(),
  title: z.string(),
  type: z.enum(LESSON_TYPES),
  /** Server-sanitized rich text (render only through SafeHtml). */
  descriptionHtml: z.string().nullable(),
  durationSeconds: z.number().int().nullable(),
  isPreview: z.boolean(),
  resources: z.array(learnResourceSchema),
  /** Neighbouring published lessons in course order (they may still need access). */
  prevLessonId: z.string().nullable(),
  nextLessonId: z.string().nullable(),
  /** Null for visitors without a session and lessons never opened. */
  progress: lessonProgressSummarySchema.nullable(),
  /** A published quiz is attached (only while the `quizzes` feature is on). Always sent. */
  hasQuiz: z.boolean().optional(),
});
export type LearnLesson = z.infer<typeof learnLessonSchema>;

// ─────────────── Admin: enrollments (API.md §8) ───────────────

/** POST /admin/enrollments — manual enrollment. `expiresAt` left out → the course policy. */
export const createManualEnrollmentRequestSchema = z
  .object({
    userId: idSchema,
    courseId: idSchema,
    reason: reasonSchema,
    expiresAt: accessEndSchema.nullable().optional(),
  })
  .strict();
export type CreateManualEnrollmentRequest = z.infer<typeof createManualEnrollmentRequestSchema>;

/** POST /admin/enrollments/:id/revoke */
export const revokeEnrollmentRequestSchema = z.object({ reason: reasonSchema }).strict();
export type RevokeEnrollmentRequest = z.infer<typeof revokeEnrollmentRequestSchema>;

/** POST /admin/enrollments/:id/extend — a new end date, or null for lifetime access. */
export const extendEnrollmentRequestSchema = z
  .object({
    expiresAt: accessEndSchema.nullable(),
    reason: reasonSchema.optional(),
  })
  .strict();
export type ExtendEnrollmentRequest = z.infer<typeof extendEnrollmentRequestSchema>;

/** GET /admin/enrollments query string. `status` uses the effective status (see below). */
export const adminEnrollmentListQuerySchema = paginationQuerySchema
  .extend({
    courseId: idSchema.optional(),
    userId: idSchema.optional(),
    status: z.enum(ENROLLMENT_STATUSES).optional(),
    /** Student name or email contains. */
    q: z
      .string()
      .trim()
      .max(100, 'Search must be at most 100 characters')
      .optional()
      .transform((value) => value || undefined),
  })
  .strict();
export type AdminEnrollmentListQuery = z.infer<typeof adminEnrollmentListQuerySchema>;

export const adminEnrollmentSchema = z.object({
  id: z.string(),
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  course: z.object({ id: z.string(), slug: z.string(), title: z.string() }),
  source: z.enum(ENROLLMENT_SOURCES),
  /** Effective status: an ACTIVE enrollment past its end date is EXPIRED. */
  status: z.enum(ENROLLMENT_STATUSES),
  enrolledAt: z.string(),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  revokedReason: z.string().nullable(),
  manualReason: z.string().nullable(),
  grantedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  orderId: z.string().nullable(),
});
export type AdminEnrollment = z.infer<typeof adminEnrollmentSchema>;

export interface AdminEnrollmentListResponse {
  data: AdminEnrollment[];
  meta: PaginationMeta;
}

// ─────────────── Lesson resources (PRD §4.12, SECURITY.md §7) ───────────────

/** Multipart field holding the file. */
export const RESOURCE_FIELD_NAME = 'file';
export const RESOURCE_TITLE_MAX_LENGTH = 200;
/** Default upload limit; the server's RESOURCE_MAX_MB setting may change it. */
export const RESOURCE_DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
/**
 * Images are decoded and re-encoded on upload, so they keep the thumbnail limit (5 MB) whatever
 * RESOURCE_MAX_MB says; only PDFs (stored as they are) use the larger limit.
 */
export const RESOURCE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const RESOURCE_ACCEPTED_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;
export type ResourceMimeType = (typeof RESOURCE_ACCEPTED_TYPES)[number];

/** Text fields sent with the upload (multipart). The title defaults to the file name. */
export const uploadResourceFieldsSchema = z
  .object({
    title: z
      .string()
      .trim()
      .max(
        RESOURCE_TITLE_MAX_LENGTH,
        `Title must be at most ${RESOURCE_TITLE_MAX_LENGTH} characters`,
      )
      .optional()
      .transform((value) => value || undefined),
  })
  .strict();
export type UploadResourceFields = z.infer<typeof uploadResourceFieldsSchema>;

export const adminLessonResourceSchema = z.object({
  id: z.string(),
  lessonId: z.string(),
  title: z.string(),
  kind: z.enum(RESOURCE_KINDS),
  filename: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  isDownloadable: z.boolean(),
  position: z.number().int(),
  createdAt: z.string(),
});
export type AdminLessonResource = z.infer<typeof adminLessonResourceSchema>;
