import {
  MIN_GATEWAY_AMOUNT_PAISE,
  type AccessPolicy,
  type ApiErrorDetail,
  type VideoProvider,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../utils/app-error.js';
import type { Db } from '../audit/audit.service.js';

export interface PublishCheckCourse {
  title: string;
  slug: string;
  shortDescription: string;
  pricePaise: number;
  salePricePaise: number | null;
  accessPolicy: AccessPolicy;
  accessDays: number | null;
  accessEndsAt: Date | null;
}

export interface PublishCheckLesson {
  isPublished: boolean;
  archivedAt: Date | null;
  videoProvider: VideoProvider | null;
  youtubeRiskAcknowledgedAt: Date | null;
}

/** Published, live lessons with a YouTube video whose warning is not confirmed (paid only). */
function unacknowledgedYoutubeCount(
  course: PublishCheckCourse,
  lessons: readonly PublishCheckLesson[],
): number {
  const isPaid = (course.salePricePaise ?? course.pricePaise) > 0;
  if (!isPaid) return 0;
  return lessons.filter(
    (lesson) =>
      lesson.isPublished &&
      lesson.archivedAt === null &&
      lesson.videoProvider === 'YOUTUBE' &&
      lesson.youtubeRiskAcknowledgedAt === null,
  ).length;
}

/**
 * Every rule a course must meet to be PUBLISHED (docs/PRD.md §4.4), as error details whose
 * `path` names the field or rule. Empty means publishable. Also used to keep a published course
 * valid while it is edited (see `newPublishIssues`).
 */
export function publishIssues(
  course: PublishCheckCourse,
  lessons: readonly PublishCheckLesson[],
  now: Date,
): ApiErrorDetail[] {
  const issues: ApiErrorDetail[] = [];
  if (!course.title.trim()) issues.push({ path: 'title', message: 'Add a title' });
  if (!course.slug) issues.push({ path: 'slug', message: 'Add a URL slug' });
  if (!course.shortDescription.trim()) {
    issues.push({ path: 'shortDescription', message: 'Add a short description' });
  }
  if (course.pricePaise < 0) {
    issues.push({ path: 'pricePaise', message: 'Price cannot be negative' });
  }
  // Under ₹1 the gateway cannot charge it, and above 0 it is not free either (prices saved
  // before the request schema checked this).
  const unpayable = (paise: number) => paise > 0 && paise < MIN_GATEWAY_AMOUNT_PAISE;
  if (unpayable(course.pricePaise)) {
    issues.push({ path: 'pricePaise', message: 'Enter 0 for free, or at least ₹1' });
  }
  if (course.salePricePaise !== null && unpayable(course.salePricePaise)) {
    issues.push({ path: 'salePricePaise', message: 'Enter 0 for free, or at least ₹1' });
  }
  if (course.salePricePaise !== null && course.salePricePaise >= course.pricePaise) {
    issues.push({ path: 'salePricePaise', message: 'Sale price must be lower than the price' });
  }
  if (course.accessPolicy === 'DAYS_AFTER_ENROLLMENT' && !course.accessDays) {
    issues.push({ path: 'accessDays', message: 'Set how many days of access students get' });
  }
  if (
    course.accessPolicy === 'FIXED_DATE' &&
    (!course.accessEndsAt || course.accessEndsAt.getTime() <= now.getTime())
  ) {
    issues.push({ path: 'accessEndsAt', message: 'The access end date must be in the future' });
  }

  const visible = lessons.filter((lesson) => lesson.isPublished && lesson.archivedAt === null);
  if (visible.length === 0) {
    issues.push({ path: 'lessons', message: 'Publish at least one lesson' });
  }
  const unacknowledgedYoutube = unacknowledgedYoutubeCount(course, lessons);
  if (unacknowledgedYoutube > 0) {
    issues.push({
      path: 'lessons.youtubeRisk',
      message: `Confirm the YouTube warning on ${unacknowledgedYoutube} lesson(s): YouTube videos are not private`,
    });
  }
  return issues;
}

export interface PublishCheckState {
  course: PublishCheckCourse;
  lessons: readonly PublishCheckLesson[];
}

/**
 * The publish-rule problems an edit of a PUBLISHED course would introduce: issues of `after`
 * that `before` did not already have, plus more unconfirmed YouTube lessons than before.
 * A problem the course already had is not blamed on an unrelated edit — notably a FIXED_DATE
 * end date that has passed since publishing, which must not block fixing a typo. Paths in
 * `alwaysCheck` are reported whenever `after` has them (the edit touched those fields).
 */
export function newPublishIssues(
  before: PublishCheckState,
  after: PublishCheckState,
  now: Date,
  alwaysCheck: readonly string[] = [],
): ApiErrorDetail[] {
  const existing = new Set(publishIssues(before.course, before.lessons, now).map((i) => i.path));
  const moreYoutube =
    unacknowledgedYoutubeCount(after.course, after.lessons) >
    unacknowledgedYoutubeCount(before.course, before.lessons);
  return publishIssues(after.course, after.lessons, now).filter(
    (issue) =>
      !existing.has(issue.path) ||
      alwaysCheck.includes(issue.path) ||
      (issue.path === 'lessons.youtubeRisk' && moreYoutube),
  );
}

/** 409 for an edit that would break the publish rules of a published course. */
export function assertNoNewPublishIssues(issues: ApiErrorDetail[]): void {
  if (issues.length > 0) {
    throw new AppError(
      409,
      'PUBLISH_REQUIREMENTS_NOT_MET',
      'A published course must keep meeting the publishing rules. Unpublish it to make this change.',
      issues,
    );
  }
}

/** The stored course columns the publish rules look at. */
export const publishRulesSelect = {
  title: true,
  slug: true,
  shortDescription: true,
  pricePaise: true,
  salePricePaise: true,
  accessPolicy: true,
  accessDays: true,
  accessEndsAt: true,
} as const satisfies Prisma.CourseSelect;

/** The course's live lessons as the publish rules see them. */
export async function publishCheckLessons(db: Db, courseId: string): Promise<PublishCheckLesson[]> {
  const lessons = await db.lesson.findMany({
    where: { courseId, archivedAt: null },
    select: {
      isPublished: true,
      archivedAt: true,
      youtubeRiskAcknowledgedAt: true,
      videoAsset: { select: { provider: true } },
    },
  });
  return lessons.map((lesson) => ({
    isPublished: lesson.isPublished,
    archivedAt: lesson.archivedAt,
    youtubeRiskAcknowledgedAt: lesson.youtubeRiskAcknowledgedAt,
    videoProvider: lesson.videoAsset?.provider ?? null,
  }));
}
