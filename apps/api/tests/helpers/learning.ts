import { randomBytes, randomUUID } from 'node:crypto';
import type request from 'supertest';
import { expect } from 'vitest';
import type {
  AccessPolicy,
  CourseStatus,
  EnrollmentStatus,
} from '../../src/generated/prisma/client.js';
import type { PrismaClient } from '../../src/lib/prisma.js';
import { expectStatus } from './auth.js';

// Direct-to-database fixtures for the learning tests (courses, lessons, enrollments).

export interface CourseFixtureInput {
  status?: CourseStatus;
  pricePaise?: number;
  salePricePaise?: number | null;
  accessPolicy?: AccessPolicy;
  accessDays?: number | null;
  accessEndsAt?: Date | null;
  allowRepurchase?: boolean;
}

export function learningFixtures(prisma: PrismaClient, prefix: string) {
  const runId = randomUUID().slice(0, 8);
  const courseIds: string[] = [];
  const assetIds: string[] = [];
  let position = 0;

  return {
    courseIds,

    async course(input: CourseFixtureInput = {}) {
      const status = input.status ?? 'PUBLISHED';
      const row = await prisma.course.create({
        data: {
          slug: `${prefix}-${runId}-${randomUUID().slice(0, 8)}`,
          title: `${prefix} course`,
          shortDescription: 'x',
          descriptionHtml: '',
          status,
          pricePaise: input.pricePaise ?? 0,
          salePricePaise: input.salePricePaise ?? null,
          accessPolicy: input.accessPolicy ?? 'LIFETIME',
          accessDays: input.accessDays ?? null,
          accessEndsAt: input.accessEndsAt ?? null,
          allowRepurchase: input.allowRepurchase ?? true,
          learningOutcomes: [],
          requirements: [],
          targetAudience: [],
          faqs: [],
          publishedAt: status === 'DRAFT' ? null : new Date(),
          archivedAt: status === 'ARCHIVED' ? new Date() : null,
        },
      });
      courseIds.push(row.id);
      const section = await prisma.courseSection.create({
        data: { courseId: row.id, title: 'Section 1', position: 0 },
      });
      return { courseId: row.id, sectionId: section.id };
    },

    async section(courseId: string, sectionPosition: number) {
      const section = await prisma.courseSection.create({
        data: { courseId, title: `Section ${sectionPosition + 1}`, position: sectionPosition },
      });
      return { courseId, sectionId: section.id };
    },

    /** A READY mock video of the given length, owned by `createdById`. */
    async video(createdById: string, durationSeconds: number | null = 600) {
      const asset = await prisma.videoAsset.create({
        data: {
          provider: 'CLOUDFLARE_STREAM',
          providerVideoId: randomBytes(16).toString('hex'),
          title: 'Fixture video',
          status: 'READY',
          durationSeconds,
          createdById,
        },
      });
      assetIds.push(asset.id);
      return asset.id;
    },

    async lesson(
      where: { courseId: string; sectionId: string },
      data: {
        type?: 'VIDEO' | 'TEXT';
        videoAssetId?: string | null;
        isPreview?: boolean;
        isPublished?: boolean;
        archived?: boolean;
        title?: string;
      } = {},
    ): Promise<string> {
      const row = await prisma.lesson.create({
        data: {
          ...where,
          title: data.title ?? `Lesson ${position}`,
          position: position++,
          type: data.type ?? 'VIDEO',
          isPreview: data.isPreview ?? false,
          isPublished: data.isPublished ?? true,
          videoAssetId: data.videoAssetId ?? null,
          archivedAt: data.archived ? new Date() : null,
          descriptionHtml: '<p>About this lesson</p>',
        },
      });
      return row.id;
    },

    async enroll(
      userId: string,
      courseId: string,
      status: EnrollmentStatus = 'ACTIVE',
      expiresAt: Date | null = null,
    ) {
      return prisma.enrollment.create({
        data: {
          userId,
          courseId,
          source: 'MANUAL',
          status,
          activeKey: status === 'ACTIVE' ? `${userId}:${courseId}` : null,
          expiresAt,
          revokedAt: status === 'REVOKED' ? new Date() : null,
        },
      });
    },

    /** Removes everything created through these fixtures (call before deleting users). */
    async cleanup(userIds: string[]) {
      await prisma.lessonProgress.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.lessonProgress.deleteMany({
        where: { lesson: { courseId: { in: courseIds } } },
      });
      await prisma.enrollment.deleteMany({ where: { courseId: { in: courseIds } } });
      await prisma.lessonResource.deleteMany({
        where: { lesson: { courseId: { in: courseIds } } },
      });
      await prisma.lesson.deleteMany({ where: { courseId: { in: courseIds } } });
      await prisma.courseSection.deleteMany({ where: { courseId: { in: courseIds } } });
      await prisma.course.deleteMany({ where: { id: { in: courseIds } } });
      await prisma.videoAsset.deleteMany({ where: { id: { in: assetIds } } });
    },
  };
}

export function expectError(res: request.Response, status: number, code: string) {
  expectStatus(res, status);
  expect(res.body.error.code).toBe(code);
}
