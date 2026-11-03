import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CompleteLessonResponse,
  DashboardResponse,
  LearnCourse,
  LearnLesson,
  LessonProgressResponse,
  MyCourse,
} from '@avp/shared';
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
import { call } from './helpers/courses.js';
import { expectError, learningFixtures } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// Player APIs and server-side progress (docs/API.md §5, PRD §4.8, TESTING.md §2 "Progress"
// and "Student isolation").

const { app, prisma } = buildTestAppWithDeps();
const fx = learningFixtures(prisma, 'learn');
const emailFor = emailFactory('learn');
const emails = {
  admin: emailFor('admin'),
  alice: emailFor('alice'),
  bob: emailFor('bob'),
  carol: emailFor('carol'),
};
type Who = keyof typeof emails;
const users = {} as Record<Who, string>;
const agents = {} as Record<Who, Agent>;

let course: { courseId: string; sectionId: string };
let section2: { courseId: string; sectionId: string };
const lessons = {} as Record<'video' | 'preview' | 'text' | 'second' | 'unpublished', string>;
let draft: { courseId: string; sectionId: string };
let draftLesson: string;

type Progress = { data: LessonProgressResponse };

function report(agent: Agent, lessonId: string, positionSeconds: number, playing = true) {
  return call(agent, 'put', `/learn/lessons/${lessonId}/progress`, { positionSeconds, playing });
}

/** Pretends the previous report was `seconds` ago (instead of waiting in the test). */
async function rewind(userId: string, lessonId: string, seconds: number) {
  await prisma.lessonProgress.update({
    where: { userId_lessonId: { userId, lessonId } },
    data: { lastHeartbeatAt: new Date(Date.now() - seconds * 1000) },
  });
}

async function progressRow(userId: string, lessonId: string) {
  return prisma.lessonProgress.findUnique({ where: { userId_lessonId: { userId, lessonId } } });
}

function beacon(agent: Agent, lessonId: string, body: string) {
  return agent
    .post(`${API}/learn/lessons/${lessonId}/progress/beacon`)
    .set('Content-Type', 'text/plain;charset=UTF-8')
    .send(body);
}

beforeAll(async () => {
  for (const [key, email] of Object.entries(emails) as [Who, string][]) {
    users[key] = (
      await createTestUser(prisma, { email, role: key === 'admin' ? 'ADMIN' : 'STUDENT' })
    ).id;
  }
  for (const key of Object.keys(emails) as Who[]) {
    agents[key] = await signedInAgent(app, emails[key]);
  }
  course = await fx.course({ pricePaise: 99_900 });
  section2 = await fx.section(course.courseId, 1);
  lessons.video = await fx.lesson(course, { videoAssetId: await fx.video(users.admin, 600) });
  lessons.preview = await fx.lesson(course, {
    videoAssetId: await fx.video(users.admin, 120),
    isPreview: true,
  });
  lessons.unpublished = await fx.lesson(course, { isPublished: false });
  lessons.text = await fx.lesson(section2, { type: 'TEXT' });
  lessons.second = await fx.lesson(section2, { videoAssetId: await fx.video(users.admin, 300) });
  draft = await fx.course({ status: 'DRAFT' });
  draftLesson = await fx.lesson(draft, { type: 'TEXT' });

  await fx.enroll(users.alice, course.courseId);
  await fx.enroll(users.carol, course.courseId);
});

afterAll(async () => {
  await fx.cleanup(Object.values(users));
  await deleteTestUsers(prisma, Object.values(emails));
  await disconnectTestPrisma();
});

describe('PUT /learn/lessons/:lessonId/progress — crediting', () => {
  it('sets a baseline on the first report, then credits real playback', async () => {
    const first = (
      expectStatus(await report(agents.alice, lessons.video, 30), 200).body as Progress
    ).data;
    expect(first).toMatchObject({ recorded: true, positionSeconds: 30, watchedSeconds: 0 });
    await rewind(users.alice, lessons.video, 15);
    const second = (
      expectStatus(await report(agents.alice, lessons.video, 45), 200).body as Progress
    ).data;
    expect(second).toMatchObject({ recorded: true, positionSeconds: 45, watchedSeconds: 15 });
  });

  it('throttles reports less than 5 s apart (nothing is written)', async () => {
    const before = await progressRow(users.alice, lessons.video);
    const res = expectStatus(await report(agents.alice, lessons.video, 50), 200);
    expect((res.body as Progress).data).toMatchObject({
      recorded: false,
      positionSeconds: before?.positionSeconds,
      watchedSeconds: before?.watchedSeconds,
    });
    const after = await progressRow(users.alice, lessons.video);
    expect(after?.positionSeconds).toBe(before?.positionSeconds);
    expect(after?.lastHeartbeatAt).toEqual(before?.lastHeartbeatAt);
  });

  it('cannot credit more than the elapsed wall-clock time (× max rate)', async () => {
    const before = await progressRow(users.alice, lessons.video);
    await rewind(users.alice, lessons.video, 10);
    const res = (expectStatus(await report(agents.alice, lessons.video, 400), 200).body as Progress)
      .data;
    // A 355 s jump after ~10 s: at most ~20 s (10 s × 2) are credited.
    const credited = res.watchedSeconds - (before?.watchedSeconds ?? 0);
    expect(credited).toBeGreaterThanOrEqual(19);
    expect(credited).toBeLessThanOrEqual(21);
    expect(res.positionSeconds).toBe(400);
    expect(res.completed).toBe(false);
  });

  it('clamps positions past the end to the duration and never exceeds it', async () => {
    await prisma.lessonProgress.update({
      where: { userId_lessonId: { userId: users.alice, lessonId: lessons.video } },
      data: { positionSeconds: 595, watchedSeconds: 598 },
    });
    await rewind(users.alice, lessons.video, 60);
    const res = (
      expectStatus(await report(agents.alice, lessons.video, 5000), 200).body as Progress
    ).data;
    expect(res.positionSeconds).toBe(600);
    expect(res.watchedSeconds).toBe(600);
  });

  it('completes at the threshold and updates the course percent', async () => {
    // Bob is enrolled now so he starts clean.
    await fx.enroll(users.bob, course.courseId);
    expectStatus(await report(agents.bob, lessons.second, 200), 200);
    await prisma.lessonProgress.update({
      where: { userId_lessonId: { userId: users.bob, lessonId: lessons.second } },
      data: { watchedSeconds: 260 },
    });
    // 90 % of 300 s = 270 s.
    await rewind(users.bob, lessons.second, 15);
    const below = (
      expectStatus(await report(agents.bob, lessons.second, 209), 200).body as Progress
    ).data;
    expect(below).toMatchObject({
      watchedSeconds: 269,
      completed: false,
      courseProgressPercent: 0,
    });
    await rewind(users.bob, lessons.second, 15);
    const done = (expectStatus(await report(agents.bob, lessons.second, 215), 200).body as Progress)
      .data;
    expect(done).toMatchObject({ completed: true, courseProgressPercent: 25 });
    expect((await progressRow(users.bob, lessons.second))?.completedAt).toBeInstanceOf(Date);
  });

  it('rejects invalid bodies', async () => {
    for (const body of [
      { positionSeconds: -1, playing: true },
      { positionSeconds: 'x', playing: true },
      { positionSeconds: 10 },
      { positionSeconds: 10, playing: true, userId: users.bob },
      { positionSeconds: 10, playing: true, watchedSeconds: 600 },
    ]) {
      expectError(
        await call(agents.alice, 'put', `/learn/lessons/${lessons.video}/progress`, body),
        400,
        'VALIDATION_ERROR',
      );
    }
  });

  it('requires a session, an enrollment and a visible lesson', async () => {
    const anon = newAgent(app);
    const token = await fetchCsrfToken(anon);
    expectError(
      await anon
        .put(`${API}/learn/lessons/${lessons.video}/progress`)
        .set('X-CSRF-Token', token)
        .send({ positionSeconds: 1, playing: true }),
      401,
      'UNAUTHENTICATED',
    );
    expectError(await report(agents.admin, lessons.video, 10), 403, 'ENROLLMENT_REQUIRED');
    // Even preview lessons need an enrollment to record progress.
    const stranger = await fx.course();
    const preview = await fx.lesson(stranger, {
      isPreview: true,
      videoAssetId: await fx.video(users.admin),
    });
    expectError(await report(agents.alice, preview, 10), 403, 'ENROLLMENT_REQUIRED');
    expect(await progressRow(users.alice, preview)).toBeNull();
    expectError(await report(agents.alice, lessons.unpublished, 10), 404, 'NOT_FOUND');
    expectError(await report(agents.alice, draftLesson, 10), 404, 'NOT_FOUND');
  });
});

describe('sendBeacon progress (text/plain body with the CSRF token inside)', () => {
  it('accepts a beacon carrying the session CSRF token', async () => {
    await rewind(users.carol, lessons.video, 0).catch(() => undefined);
    const token = await fetchCsrfToken(agents.carol);
    const res = await beacon(
      agents.carol,
      lessons.video,
      JSON.stringify({ positionSeconds: 77, playing: false, csrfToken: token }),
    );
    expectStatus(res, 204);
    expect((await progressRow(users.carol, lessons.video))?.positionSeconds).toBe(77);
  });

  it('rejects a beacon without a token, with a bad token or with another session’s token', async () => {
    const before = await progressRow(users.carol, lessons.video);
    const aliceToken = await fetchCsrfToken(agents.alice);
    for (const body of [
      JSON.stringify({ positionSeconds: 90, playing: false }),
      JSON.stringify({ positionSeconds: 90, playing: false, csrfToken: 'forged' }),
      JSON.stringify({ positionSeconds: 90, playing: false, csrfToken: aliceToken }),
      'not json',
    ]) {
      await rewind(users.carol, lessons.video, 30);
      expectError(await beacon(agents.carol, lessons.video, body), 403, 'CSRF_INVALID');
    }
    expect((await progressRow(users.carol, lessons.video))?.positionSeconds).toBe(
      before?.positionSeconds,
    );
  });

  it('still enforces the Origin check', async () => {
    const token = await fetchCsrfToken(agents.carol);
    const res = await beacon(
      agents.carol,
      lessons.video,
      JSON.stringify({ positionSeconds: 90, playing: false, csrfToken: token }),
    ).set('Origin', 'https://evil.example');
    expectError(res, 403, 'CSRF_INVALID');
  });

  it('accepts the body token only on the beacon path', async () => {
    const token = await fetchCsrfToken(agents.carol);
    const res = await agents.carol
      .put(`${API}/learn/lessons/${lessons.video}/progress`)
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify({ positionSeconds: 90, playing: false, csrfToken: token }));
    expectError(res, 403, 'CSRF_INVALID');
    const complete = await agents.carol
      .post(`${API}/learn/lessons/${lessons.text}/complete`)
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify({ csrfToken: token }));
    expectError(complete, 403, 'CSRF_INVALID');
  });
});

describe('POST /learn/lessons/:lessonId/complete', () => {
  it('completes TEXT lessons only, idempotently', async () => {
    const res = expectStatus(
      await call(agents.carol, 'post', `/learn/lessons/${lessons.text}/complete`),
      200,
    );
    expect((res.body as { data: CompleteLessonResponse }).data).toEqual({
      completed: true,
      courseProgressPercent: 25,
    });
    const firstAt = (await progressRow(users.carol, lessons.text))?.completedAt;
    expectStatus(await call(agents.carol, 'post', `/learn/lessons/${lessons.text}/complete`), 200);
    expect((await progressRow(users.carol, lessons.text))?.completedAt).toEqual(firstAt);
    expectError(
      await call(agents.carol, 'post', `/learn/lessons/${lessons.video}/complete`),
      409,
      'ILLEGAL_STATE',
    );
    expectError(
      await call(agents.admin, 'post', `/learn/lessons/${lessons.text}/complete`),
      403,
      'ENROLLMENT_REQUIRED',
    );
  });

  it('also completes VIDEO lessons whose length is unknown (they cannot auto-complete)', async () => {
    const own = await fx.course();
    const unknownLength = await fx.lesson(own, {
      videoAssetId: await fx.video(users.admin, null),
    });
    const knownLength = await fx.lesson(own, { videoAssetId: await fx.video(users.admin, 300) });
    await fx.enroll(users.bob, own.courseId);
    const res = expectStatus(
      await call(agents.bob, 'post', `/learn/lessons/${unknownLength}/complete`),
      200,
    );
    expect((res.body as { data: CompleteLessonResponse }).data).toEqual({
      completed: true,
      courseProgressPercent: 50,
    });
    expect((await progressRow(users.bob, unknownLength))?.completed).toBe(true);
    expectError(
      await call(agents.bob, 'post', `/learn/lessons/${knownLength}/complete`),
      409,
      'ILLEGAL_STATE',
    );
  });
});

describe('GET /learn/courses/:courseId', () => {
  it('returns the published curriculum with the student’s progress', async () => {
    const res = await agents.carol.get(`${API}/learn/courses/${course.courseId}`);
    const data = (expectStatus(res, 200).body as { data: LearnCourse }).data;
    expect(data.preview).toBe(false);
    expect(data.enrollment).toMatchObject({ status: 'ACTIVE' });
    const ids = data.sections.flatMap((s) => s.lessons.map((l) => l.id));
    expect(ids).toEqual([lessons.video, lessons.preview, lessons.text, lessons.second]);
    expect(ids).not.toContain(lessons.unpublished);
    const text = data.sections[1]?.lessons.find((l) => l.id === lessons.text);
    expect(text?.progress).toMatchObject({ completed: true, watchedPercent: 100 });
    expect(data).toMatchObject({ completedLessons: 1, totalLessons: 4, progressPercent: 25 });
    expect(data.resumeLessonId).toBe(lessons.text);
    // Nothing internal leaks.
    expect(JSON.stringify(data)).not.toMatch(/providerVideoId|storageKey|videoAssetId/);
  });

  it('recalculates the percent when a lesson is unpublished', async () => {
    await prisma.lesson.update({ where: { id: lessons.second }, data: { isPublished: false } });
    try {
      const res = await agents.carol.get(`${API}/learn/courses/${course.courseId}`);
      expect((res.body as { data: LearnCourse }).data).toMatchObject({
        totalLessons: 3,
        completedLessons: 1,
        progressPercent: 33,
      });
    } finally {
      await prisma.lesson.update({ where: { id: lessons.second }, data: { isPublished: true } });
    }
  });

  it('refuses students without access and hides draft courses', async () => {
    const other = await fx.course();
    await fx.lesson(other, {});
    expectError(
      await agents.bob.get(`${API}/learn/courses/${other.courseId}`),
      403,
      'ENROLLMENT_REQUIRED',
    );
    expectError(await agents.alice.get(`${API}/learn/courses/${draft.courseId}`), 404, 'NOT_FOUND');
    expectError(
      await newAgent(app).get(`${API}/learn/courses/${course.courseId}`),
      401,
      'UNAUTHENTICATED',
    );
  });

  it('lets an admin preview any course, drafts included', async () => {
    const res = await agents.admin.get(`${API}/learn/courses/${draft.courseId}`);
    const data = (expectStatus(res, 200).body as { data: LearnCourse }).data;
    expect(data).toMatchObject({ preview: true, enrollment: null });
    expect(data.sections[0]?.lessons[0]?.id).toBe(draftLesson);
  });
});

describe('GET /learn/lessons/:lessonId', () => {
  it('shows preview lessons to anyone, without progress', async () => {
    const res = await newAgent(app).get(`${API}/learn/lessons/${lessons.preview}`);
    expect((expectStatus(res, 200).body as { data: LearnLesson }).data).toMatchObject({
      id: lessons.preview,
      isPreview: true,
      durationSeconds: 120,
      prevLessonId: lessons.video,
      nextLessonId: lessons.text,
      progress: null,
      descriptionHtml: '<p>About this lesson</p>',
    });
  });

  it('gives prev/next across sections and the student’s own progress', async () => {
    const res = await agents.carol.get(`${API}/learn/lessons/${lessons.text}`);
    const data = (expectStatus(res, 200).body as { data: LearnLesson }).data;
    expect(data).toMatchObject({
      prevLessonId: lessons.preview,
      nextLessonId: lessons.second,
      sectionId: section2.sectionId,
      progress: { completed: true },
    });
    const first = (await agents.carol.get(`${API}/learn/lessons/${lessons.video}`)).body as {
      data: LearnLesson;
    };
    expect(first.data.prevLessonId).toBeNull();
  });

  it('needs access for other lessons', async () => {
    expectError(
      await newAgent(app).get(`${API}/learn/lessons/${lessons.video}`),
      401,
      'UNAUTHENTICATED',
    );
    const outsider = await signedInAgent(app, emails.admin);
    // Admins may read any live lesson (preview), even unpublished ones.
    expectStatus(await outsider.get(`${API}/learn/lessons/${lessons.unpublished}`), 200);
    expectError(
      await agents.alice.get(`${API}/learn/lessons/${lessons.unpublished}`),
      404,
      'NOT_FOUND',
    );
  });
});

describe('student isolation', () => {
  it('a student only ever sees their own progress', async () => {
    // Alice has progress on the video lesson; Bob is enrolled but has not watched it.
    const bobView = (await agents.bob.get(`${API}/learn/lessons/${lessons.video}`)).body as {
      data: LearnLesson;
    };
    expect(bobView.data.progress).toBeNull();
    const bobCourse = (await agents.bob.get(`${API}/learn/courses/${course.courseId}`)).body as {
      data: LearnCourse;
    };
    const video = bobCourse.data.sections[0]?.lessons.find((l) => l.id === lessons.video);
    expect(video?.progress).toBeNull();
    // Writing never touches another student's row.
    const aliceBefore = await progressRow(users.alice, lessons.video);
    expectStatus(await report(agents.bob, lessons.video, 10), 200);
    expect(await progressRow(users.alice, lessons.video)).toEqual(aliceBefore);
  });

  it('a student who is not enrolled cannot read or write progress in the course', async () => {
    const other = await fx.course();
    const lesson = await fx.lesson(other, { videoAssetId: await fx.video(users.admin) });
    await fx.enroll(users.alice, other.courseId);
    expectStatus(await report(agents.alice, lesson, 5), 200);
    expectError(await report(agents.bob, lesson, 5), 403, 'ENROLLMENT_REQUIRED');
    expectError(await agents.bob.get(`${API}/learn/lessons/${lesson}`), 403, 'ENROLLMENT_REQUIRED');
    expectError(
      await agents.bob.get(`${API}/learn/courses/${other.courseId}`),
      403,
      'ENROLLMENT_REQUIRED',
    );
    const bobCourses = (await agents.bob.get(`${API}/me/courses`)).body as { data: MyCourse[] };
    expect(bobCourses.data.map((c) => c.course.id)).not.toContain(other.courseId);
  });
});

describe('GET /me/courses and /me/dashboard', () => {
  it('lists enrollments with progress and the last lesson', async () => {
    const res = await agents.carol.get(`${API}/me/courses`);
    const mine = (expectStatus(res, 200).body as { data: MyCourse[] }).data;
    const entry = mine.find((c) => c.course.id === course.courseId);
    expect(entry).toMatchObject({
      canAccess: true,
      canRepurchase: false,
      completedLessons: 1,
      totalLessons: 4,
      progressPercent: 25,
      enrollment: { status: 'ACTIVE', source: 'MANUAL' },
    });
    expect(entry?.lastLesson?.id).toBeDefined();
  });

  it('summarises the student’s learning', async () => {
    const res = await agents.carol.get(`${API}/me/dashboard`);
    const data = (expectStatus(res, 200).body as { data: DashboardResponse }).data;
    expect(data.counts).toMatchObject({
      activeCourses: 1,
      completedCourses: 0,
      inProgressCourses: 1,
    });
    expect(data.continueLearning).toMatchObject({ courseId: course.courseId, progressPercent: 25 });
    expect(data.recentLessons.length).toBeGreaterThanOrEqual(2);
    expect(data.recentPurchases).toEqual([]);
  });

  it('needs a session', async () => {
    expectError(await newAgent(app).get(`${API}/me/dashboard`), 401, 'UNAUTHENTICATED');
  });
});
