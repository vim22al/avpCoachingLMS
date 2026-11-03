import { randomBytes, randomUUID } from 'node:crypto';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlaybackResponse } from '@avp/shared';
import type { CourseStatus, EnrollmentStatus } from '../src/generated/prisma/client.js';
import {
  API,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  fetchCsrfToken,
  newAgent,
  signedInAgent,
  type Agent,
} from './helpers/auth.js';
import { call, deleteTestCourses, slugFactory } from './helpers/courses.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// Playback authorization (docs/ARCHITECTURE.md §5.3, TESTING.md §2 "Video").

const { app, prisma } = buildTestAppWithDeps();
const emailFor = emailFactory('playback');
const slugFor = slugFactory('playback');
const DAY = 86_400_000;
const emails = {
  admin: emailFor('admin'),
  enrolled: emailFor('enrolled'),
  stranger: emailFor('stranger'),
  lapsed: emailFor('lapsed'),
  expired: emailFor('expired'),
  revoked: emailFor('revoked'),
};
const courseIds: string[] = [];
const users: Record<keyof typeof emails, string> = {} as Record<keyof typeof emails, string>;
const agents = {} as Record<keyof typeof emails, Agent>;

const lessons = {} as Record<
  | 'paid'
  | 'preview'
  | 'processing'
  | 'unpublished'
  | 'text'
  | 'noVideo'
  | 'draftPreview'
  | 'archivedCourse'
  | 'archivedPreview'
  | 'deleted',
  string
>;
const YOUTUBE_ID = randomBytes(8).toString('base64url').slice(0, 11);

async function asset(status: 'READY' | 'PROCESSING', provider: 'CLOUDFLARE_STREAM' | 'YOUTUBE') {
  const row = await prisma.videoAsset.create({
    data: {
      provider,
      providerVideoId: provider === 'YOUTUBE' ? YOUTUBE_ID : randomBytes(16).toString('hex'),
      title: 'Fixture video',
      status,
      durationSeconds: status === 'READY' ? 600 : null,
      createdById: users.admin,
    },
  });
  return row.id;
}

async function course(status: CourseStatus): Promise<{ courseId: string; sectionId: string }> {
  const row = await prisma.course.create({
    data: {
      slug: slugFor(randomUUID().slice(0, 8)),
      title: 'Playback course',
      shortDescription: 'x',
      descriptionHtml: '',
      status,
      pricePaise: 99_900,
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
    data: { courseId: row.id, title: 'S', position: 0 },
  });
  return { courseId: row.id, sectionId: section.id };
}

let position = 0;
async function lesson(
  where: { courseId: string; sectionId: string },
  data: {
    videoAssetId?: string | null;
    isPreview?: boolean;
    isPublished?: boolean;
    type?: 'VIDEO' | 'TEXT';
    archived?: boolean;
  },
): Promise<string> {
  const row = await prisma.lesson.create({
    data: {
      ...where,
      title: `Lesson ${position}`,
      position: position++,
      type: data.type ?? 'VIDEO',
      isPreview: data.isPreview ?? false,
      isPublished: data.isPublished ?? true,
      videoAssetId: data.videoAssetId ?? null,
      archivedAt: data.archived ? new Date() : null,
    },
  });
  return row.id;
}

async function enroll(
  user: string,
  courseId: string,
  status: EnrollmentStatus,
  expiresAt: Date | null = null,
) {
  await prisma.enrollment.create({
    data: {
      userId: user,
      courseId,
      source: 'MANUAL',
      status,
      activeKey: status === 'ACTIVE' ? `${user}:${courseId}` : null,
      expiresAt,
      revokedAt: status === 'REVOKED' ? new Date() : null,
    },
  });
}

async function play(agent: Agent | null, lessonId: string) {
  if (!agent) {
    // An anonymous browser still needs a CSRF token (it is a POST).
    const anon = newAgent(app);
    const token = await fetchCsrfToken(anon);
    return anon.post(`${API}/learn/lessons/${lessonId}/playback`).set('X-CSRF-Token', token);
  }
  return call(agent, 'post', `/learn/lessons/${lessonId}/playback`);
}

function expectError(res: request.Response, status: number, code: string) {
  expectStatus(res, status);
  expect(res.body.error.code).toBe(code);
}

beforeAll(async () => {
  for (const [key, email] of Object.entries(emails) as [keyof typeof emails, string][]) {
    const user = await createTestUser(prisma, {
      email,
      role: key === 'admin' ? 'ADMIN' : 'STUDENT',
    });
    users[key] = user.id;
  }
  // Sign-ins are independent (one user each), so they run together.
  await Promise.all(
    (Object.keys(emails) as (keyof typeof emails)[]).map(async (key) => {
      agents[key] = await signedInAgent(app, emails[key]);
    }),
  );

  const ready = await asset('READY', 'CLOUDFLARE_STREAM');
  const youtube = await asset('READY', 'YOUTUBE');
  const processing = await asset('PROCESSING', 'CLOUDFLARE_STREAM');

  const live = await course('PUBLISHED');
  lessons.paid = await lesson(live, { videoAssetId: ready });
  lessons.preview = await lesson(live, { videoAssetId: youtube, isPreview: true });
  lessons.processing = await lesson(live, { videoAssetId: processing });
  lessons.unpublished = await lesson(live, { videoAssetId: ready, isPublished: false });
  lessons.text = await lesson(live, { type: 'TEXT' });
  lessons.noVideo = await lesson(live, {});
  lessons.deleted = await lesson(live, { videoAssetId: ready, archived: true });

  const draft = await course('DRAFT');
  lessons.draftPreview = await lesson(draft, { videoAssetId: ready, isPreview: true });

  const archived = await course('ARCHIVED');
  lessons.archivedCourse = await lesson(archived, { videoAssetId: ready });
  lessons.archivedPreview = await lesson(archived, { videoAssetId: ready, isPreview: true });

  await enroll(users.enrolled, live.courseId, 'ACTIVE', new Date(Date.now() + 30 * DAY));
  await enroll(users.enrolled, archived.courseId, 'ACTIVE');
  await enroll(users.enrolled, draft.courseId, 'ACTIVE');
  // ACTIVE but past its end date: the expiry job has not run yet.
  await enroll(users.lapsed, live.courseId, 'ACTIVE', new Date(Date.now() - DAY));
  await enroll(users.expired, live.courseId, 'EXPIRED', new Date(Date.now() - DAY));
  await enroll(users.revoked, live.courseId, 'REVOKED');

  await prisma.lessonProgress.create({
    data: { userId: users.enrolled, lessonId: lessons.paid, positionSeconds: 42 },
  });
});

afterAll(async () => {
  await prisma.lessonProgress.deleteMany({ where: { userId: users.enrolled } });
  await deleteTestCourses(prisma, courseIds);
  await prisma.videoAsset.deleteMany({ where: { createdById: users.admin } });
  await deleteTestUsers(prisma, Object.values(emails));
  await disconnectTestPrisma();
});

describe('paid lesson playback', () => {
  it('denies anonymous visitors', async () => {
    expectError(await play(null, lessons.paid), 401, 'UNAUTHENTICATED');
  });

  it('denies signed-in users without an enrollment', async () => {
    expectError(await play(agents.stranger, lessons.paid), 403, 'ENROLLMENT_REQUIRED');
  });

  it('denies admins on the student route (they use the audit-logged preview)', async () => {
    expectError(await play(agents.admin, lessons.paid), 403, 'ENROLLMENT_REQUIRED');
  });

  it('gives an enrolled student a short-lived token and their resume position', async () => {
    const res = await play(agents.enrolled, lessons.paid);
    const body = (expectStatus(res, 200).body as { data: PlaybackResponse }).data;
    expect(body).toMatchObject({
      provider: 'mock',
      title: expect.any(String),
      durationSeconds: 600,
      resumePositionSeconds: 42,
    });
    if (body.provider !== 'mock') throw new Error('expected mock playback');
    const ttl = new Date(body.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(119 * 60_000);
    expect(ttl).toBeLessThanOrEqual(120 * 60_000);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('treats an ACTIVE enrollment past its end date as expired', async () => {
    expectError(await play(agents.lapsed, lessons.paid), 403, 'ENROLLMENT_EXPIRED');
  });

  it('denies expired and revoked enrollments', async () => {
    expectError(await play(agents.expired, lessons.paid), 403, 'ENROLLMENT_EXPIRED');
    expectError(await play(agents.revoked, lessons.paid), 403, 'ENROLLMENT_REVOKED');
  });

  it('keeps access for enrolled students after the course is archived', async () => {
    expectStatus(await play(agents.enrolled, lessons.archivedCourse), 200);
  });
});

describe('video readiness', () => {
  it('answers 409 VIDEO_NOT_READY for a processing video', async () => {
    expectError(await play(agents.enrolled, lessons.processing), 409, 'VIDEO_NOT_READY');
  });

  it('checks access before revealing that a video is not ready', async () => {
    expectError(await play(agents.stranger, lessons.processing), 403, 'ENROLLMENT_REQUIRED');
    expectError(await play(null, lessons.processing), 401, 'UNAUTHENTICATED');
  });

  it('answers 409 for lessons without a video', async () => {
    expectError(await play(agents.enrolled, lessons.text), 409, 'VIDEO_NOT_READY');
    expectError(await play(agents.enrolled, lessons.noVideo), 409, 'VIDEO_NOT_READY');
  });
});

describe('preview lessons', () => {
  it('play for anonymous visitors, as a privacy-enhanced YouTube embed', async () => {
    const res = await play(null, lessons.preview);
    expect((expectStatus(res, 200).body as { data: PlaybackResponse }).data).toMatchObject({
      provider: 'youtube',
      videoId: YOUTUBE_ID,
      embedUrl: `https://www.youtube-nocookie.com/embed/${YOUTUBE_ID}`,
      resumePositionSeconds: 0,
    });
  });

  it('are not open in draft or archived courses', async () => {
    expectError(await play(null, lessons.draftPreview), 404, 'NOT_FOUND');
    expectError(await play(null, lessons.archivedPreview), 401, 'UNAUTHENTICATED');
  });
});

describe('hidden lessons', () => {
  it('answer 404 for unpublished, deleted, draft-course and unknown lessons, even when enrolled', async () => {
    for (const id of [
      lessons.unpublished,
      lessons.deleted,
      lessons.draftPreview,
      randomUUID(),
      'not-a-uuid',
    ]) {
      expectError(await play(agents.enrolled, id), 404, 'NOT_FOUND');
    }
  });
});

describe('admin lesson preview', () => {
  it('plays draft and unpublished lessons and audit-logs it', async () => {
    for (const id of [lessons.draftPreview, lessons.unpublished]) {
      const res = await call(agents.admin, 'post', `/admin/lessons/${id}/preview-playback`);
      expect((expectStatus(res, 200).body as { data: PlaybackResponse }).data.provider).toBe(
        'mock',
      );
      expect(
        await prisma.auditLog.count({
          where: { action: 'lesson.preview_playback', entityId: id, actorUserId: users.admin },
        }),
      ).toBe(1);
    }
  });

  it('still refuses deleted lessons and videos that are not ready', async () => {
    expectError(
      await call(agents.admin, 'post', `/admin/lessons/${lessons.deleted}/preview-playback`),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call(agents.admin, 'post', `/admin/lessons/${lessons.processing}/preview-playback`),
      409,
      'VIDEO_NOT_READY',
    );
  });

  it('is admin-only', async () => {
    expectError(
      await call(agents.enrolled, 'post', `/admin/lessons/${lessons.paid}/preview-playback`),
      403,
      'FORBIDDEN',
    );
  });
});
