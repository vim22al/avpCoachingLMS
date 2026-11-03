import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminQuiz,
  LearnCourse,
  QuizAttemptResult,
  QuizAttemptSummary,
  StudentQuiz,
} from '@avp/shared';
import {
  API,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  signedInAgent,
  type Agent,
} from './helpers/auth.js';
import { call } from './helpers/courses.js';
import { resetFeatures, setFeature } from './helpers/features.js';
import { expectError, learningFixtures } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

const { app, prisma } = buildTestAppWithDeps();
const fx = learningFixtures(prisma, 'quiz');
const emailFor = emailFactory('quiz');
const emails = {
  admin: emailFor('admin'),
  student: emailFor('student'),
  outsider: emailFor('outsider'),
};
const ids = {} as Record<keyof typeof emails, string>;
let admin: Agent;
let student: Agent;
let outsider: Agent;
let courseId: string;
let lessonId: string;
let otherLessonId: string;

const quizBody = {
  title: 'Check your understanding',
  passingPercent: 100,
  maxAttempts: 2,
  isPublished: true,
  questions: [
    {
      prompt: 'Pick the right one',
      type: 'SINGLE',
      options: [
        { text: 'Right', isCorrect: true },
        { text: 'Wrong', isCorrect: false },
      ],
    },
    {
      prompt: 'Pick both right ones',
      type: 'MULTIPLE',
      points: 2,
      options: [
        { text: 'A', isCorrect: true },
        { text: 'B', isCorrect: true },
        { text: 'C', isCorrect: false },
      ],
    },
  ],
};

beforeAll(async () => {
  await resetFeatures(prisma);
  for (const key of Object.keys(emails) as (keyof typeof emails)[]) {
    const user = await createTestUser(prisma, {
      email: emails[key],
      role: key === 'admin' ? 'ADMIN' : 'STUDENT',
    });
    ids[key] = user.id;
  }
  const course = await fx.course();
  courseId = course.courseId;
  lessonId = await fx.lesson(course, { type: 'TEXT' });
  otherLessonId = await fx.lesson(course, { type: 'TEXT' });
  await fx.enroll(ids.student, courseId);
  admin = await signedInAgent(app, emails.admin);
  student = await signedInAgent(app, emails.student);
  outsider = await signedInAgent(app, emails.outsider);
});

afterAll(async () => {
  const userIds = Object.values(ids);
  await prisma.quizAttempt.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.quiz.deleteMany({ where: { lesson: { courseId } } });
  await fx.cleanup(userIds);
  await deleteTestUsers(prisma, Object.values(emails));
  await resetFeatures(prisma);
  await disconnectTestPrisma();
});

describe('quizzes', () => {
  it('are 404 everywhere while the flag is off', async () => {
    expectError(
      await call(admin, 'put', `/admin/lessons/${lessonId}/quiz`, quizBody),
      404,
      'NOT_FOUND',
    );
    expectError(await call(admin, 'get', `/admin/lessons/${lessonId}/quiz`), 404, 'NOT_FOUND');
    expectError(await student.get(`${API}/learn/lessons/${lessonId}/quiz`), 404, 'NOT_FOUND');
    // Even anonymous visitors see 404, not 401.
    expectError(await request(app).get(`${API}/learn/lessons/${lessonId}/quiz`), 404, 'NOT_FOUND');
    expectError(
      await call(student, 'post', `/learn/lessons/${lessonId}/quiz/attempts`, { answers: [] }),
      404,
      'NOT_FOUND',
    );
  });

  let quiz: AdminQuiz;

  it('admin creates the quiz (with correct answers in the admin view)', async () => {
    await setFeature(prisma, 'quizzes', true);
    const res = expectStatus(
      await call(admin, 'put', `/admin/lessons/${lessonId}/quiz`, quizBody),
      201,
    );
    quiz = res.body.data as AdminQuiz;
    expect(quiz.questions).toHaveLength(2);
    expect(quiz.questions[1]?.options.filter((o) => o.isCorrect)).toHaveLength(2);
    const again = expectStatus(await call(admin, 'get', `/admin/lessons/${lessonId}/quiz`), 200);
    expect(again.body.data.id).toBe(quiz.id);
    // Invalid body (two correct options on a single-choice question) → 400.
    const bad = structuredClone(quizBody);
    bad.questions[0]!.options[1]!.isCorrect = true;
    expectError(
      await call(admin, 'put', `/admin/lessons/${lessonId}/quiz`, bad),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('never sends correct answers to students', async () => {
    const res = expectStatus(await student.get(`${API}/learn/lessons/${lessonId}/quiz`), 200);
    const data = res.body.data as StudentQuiz;
    expect(JSON.stringify(res.body)).not.toMatch(/isCorrect/);
    expect(data.questions[0]?.options[0]).toEqual({
      id: quiz.questions[0]?.options[0]?.id,
      text: 'Right',
    });
    expect(data).toMatchObject({ attemptsUsed: 0, attemptsRemaining: 2, passed: false });
  });

  it('applies the lesson access rules', async () => {
    expectError(
      await request(app).get(`${API}/learn/lessons/${lessonId}/quiz`),
      401,
      'UNAUTHENTICATED',
    );
    expectError(
      await outsider.get(`${API}/learn/lessons/${lessonId}/quiz`),
      403,
      'ENROLLMENT_REQUIRED',
    );
    expectError(
      await call(outsider, 'post', `/learn/lessons/${lessonId}/quiz/attempts`, { answers: [] }),
      403,
      'ENROLLMENT_REQUIRED',
    );
    // A lesson without a quiz.
    expectError(await student.get(`${API}/learn/lessons/${otherLessonId}/quiz`), 404, 'NOT_FOUND');
  });

  it('grades on the server, limits attempts and completes the lesson on a pass', async () => {
    const [q1, q2] = quiz.questions;
    const right1 = q1!.options[0]!.id;
    const [a, b, c] = q2!.options.map((o) => o.id);

    expectError(
      await call(student, 'post', `/learn/lessons/${lessonId}/quiz/attempts`, {
        answers: [{ questionId: q1!.id, optionIds: [a] }],
      }),
      400,
      'VALIDATION_ERROR',
    );

    // Single right, multiple only partly right → 1 of 3 points.
    const first = expectStatus(
      await call(student, 'post', `/learn/lessons/${lessonId}/quiz/attempts`, {
        answers: [
          { questionId: q1!.id, optionIds: [right1] },
          { questionId: q2!.id, optionIds: [a, c] },
        ],
      }),
      201,
    ).body.data as QuizAttemptResult;
    expect(first).toMatchObject({
      attemptNumber: 1,
      scorePercent: 33,
      passed: false,
      lessonCompleted: false,
      attemptsRemaining: 1,
    });
    expect(first.questions).toEqual([
      { questionId: q1!.id, correct: true },
      { questionId: q2!.id, correct: false },
    ]);
    expect(JSON.stringify(first)).not.toMatch(/isCorrect/);

    const second = expectStatus(
      await call(student, 'post', `/learn/lessons/${lessonId}/quiz/attempts`, {
        answers: [
          { questionId: q1!.id, optionIds: [right1] },
          { questionId: q2!.id, optionIds: [b, a] },
        ],
      }),
      201,
    ).body.data as QuizAttemptResult;
    expect(second).toMatchObject({
      attemptNumber: 2,
      scorePercent: 100,
      passed: true,
      lessonCompleted: true,
      attemptsRemaining: 0,
      courseProgressPercent: 50,
    });
    const progress = await prisma.lessonProgress.findUniqueOrThrow({
      where: { userId_lessonId: { userId: ids.student, lessonId } },
    });
    expect(progress.completed).toBe(true);

    expectError(
      await call(student, 'post', `/learn/lessons/${lessonId}/quiz/attempts`, { answers: [] }),
      409,
      'ATTEMPT_LIMIT_REACHED',
    );
    const history = expectStatus(
      await student.get(`${API}/learn/lessons/${lessonId}/quiz/attempts`),
      200,
    );
    expect((history.body.data as QuizAttemptSummary[]).map((row) => row.attemptNumber)).toEqual([
      2, 1,
    ]);
    const view = expectStatus(await student.get(`${API}/learn/lessons/${lessonId}/quiz`), 200);
    expect(view.body.data).toMatchObject({ passed: true, bestScorePercent: 100, attemptsUsed: 2 });
  });

  it('flags lessons with a quiz in the player API', async () => {
    const course = expectStatus(await student.get(`${API}/learn/courses/${courseId}`), 200);
    const lessons = (course.body.data as LearnCourse).sections.flatMap((s) => s.lessons);
    expect(lessons.find((l) => l.id === lessonId)?.hasQuiz).toBe(true);
    expect(lessons.find((l) => l.id === otherLessonId)?.hasQuiz).toBe(false);
    const lesson = expectStatus(await student.get(`${API}/learn/lessons/${lessonId}`), 200);
    expect(lesson.body.data.hasQuiz).toBe(true);
  });

  it('keeps answered questions: removing them or deleting the quiz is refused', async () => {
    const withoutFirst = {
      ...quizBody,
      questions: quiz.questions.slice(1).map((q) => ({
        id: q.id,
        prompt: q.prompt,
        type: q.type,
        points: q.points,
        options: q.options,
      })),
    };
    expectError(
      await call(admin, 'put', `/admin/lessons/${lessonId}/quiz`, withoutFirst),
      409,
      'HAS_ATTEMPTS',
    );
    expectError(
      await call(admin, 'delete', `/admin/lessons/${lessonId}/quiz`),
      409,
      'HAS_ATTEMPTS',
    );
    // Editing in place (same ids) is fine, and unpublishing hides it from students.
    const kept = {
      ...quizBody,
      isPublished: false,
      questions: quiz.questions.map((q) => ({
        id: q.id,
        prompt: `${q.prompt}?`,
        type: q.type,
        points: q.points,
        options: q.options,
      })),
    };
    const res = expectStatus(
      await call(admin, 'put', `/admin/lessons/${lessonId}/quiz`, kept),
      200,
    );
    expect((res.body.data as AdminQuiz).questions.map((q) => q.id)).toEqual(
      quiz.questions.map((q) => q.id),
    );
    expect(res.body.data.attemptCount).toBe(2);
    expectError(await student.get(`${API}/learn/lessons/${lessonId}/quiz`), 404, 'NOT_FOUND');
  });

  it('deletes a quiz nobody has taken', async () => {
    expectStatus(
      await call(admin, 'put', `/admin/lessons/${otherLessonId}/quiz`, {
        ...quizBody,
        isPublished: false,
      }),
      201,
    );
    expectStatus(await call(admin, 'delete', `/admin/lessons/${otherLessonId}/quiz`), 204);
    expectError(await call(admin, 'get', `/admin/lessons/${otherLessonId}/quiz`), 404, 'NOT_FOUND');
  });
});
