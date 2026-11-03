import type {
  AdminQuiz,
  QuizAttemptResult,
  QuizAttemptSummary,
  StudentQuiz,
  SubmitQuizAttemptRequest,
  upsertQuizRequestSchema,
} from '@avp/shared';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { AppError } from '../../utils/app-error.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { isUniqueViolation, notFound, validationError } from '../courses/course-helpers.js';
import {
  assertCanAccessLesson,
  getCourseAccess,
  lessonForAccessSelect,
  lessonNotFound,
  type Viewer,
} from '../learning/access.service.js';
import { coursePercent, ensureProgressRow } from '../learning/learning.service.js';
import { assertFeatureEnabled } from '../settings/feature-flags.js';
import { AnswerError, gradeQuiz } from './quiz-grading.js';

// Lesson quizzes (PRD §4.14, docs/API.md §9; contracts and scoring rules in
// packages/shared/src/schemas/quizzes.ts). Every route — admin and student — answers 404 while
// the `quizzes` flag is off. Students reach a quiz through the single lesson-access rule plus a
// current enrollment (as for progress): no session → 401, no access → 403, unpublished lesson or
// quiz → 404. `isCorrect` is read only for grading and the admin view.
//
// Quiz ↔ completion: passing a lesson's quiz marks that lesson complete (it counts like
// finishing the video or "Mark complete"; it is not an extra requirement), and can therefore
// complete the course and issue its certificate.

type UpsertQuizInput = z.output<typeof upsertQuizRequestSchema>;

const quizNotFound = () => notFound('Quiz');

const adminQuizSelect = {
  id: true,
  lessonId: true,
  title: true,
  passingPercent: true,
  maxAttempts: true,
  isPublished: true,
  createdAt: true,
  updatedAt: true,
  questions: {
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      prompt: true,
      type: true,
      points: true,
      options: {
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        select: { id: true, text: true, isCorrect: true },
      },
    },
  },
  _count: { select: { attempts: { where: { submittedAt: { not: null } } } } },
} as const satisfies Prisma.QuizSelect;

type AdminQuizRow = Prisma.QuizGetPayload<{ select: typeof adminQuizSelect }>;

function toAdminQuiz(row: AdminQuizRow): AdminQuiz {
  return {
    id: row.id,
    lessonId: row.lessonId,
    title: row.title,
    passingPercent: row.passingPercent,
    maxAttempts: row.maxAttempts,
    isPublished: row.isPublished,
    questions: row.questions,
    attemptCount: row._count.attempts,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const attemptSummarySelect = {
  id: true,
  attemptNumber: true,
  scorePercent: true,
  passed: true,
  submittedAt: true,
} as const satisfies Prisma.QuizAttemptSelect;

type AttemptRow = Prisma.QuizAttemptGetPayload<{ select: typeof attemptSummarySelect }>;

function toSummary(row: AttemptRow): QuizAttemptSummary {
  return {
    id: row.id,
    attemptNumber: row.attemptNumber,
    scorePercent: row.scorePercent ?? 0,
    passed: row.passed ?? false,
    submittedAt: (row.submittedAt ?? new Date(0)).toISOString(),
  };
}

export interface QuizServiceDeps {
  prisma: PrismaClient;
  /** Called after a quiz pass completes a lesson (certificates). Must not throw. */
  onLessonCompleted?: (userId: string, courseId: string) => Promise<void>;
}

export function createQuizService({ prisma, onLessonCompleted }: QuizServiceDeps) {
  /** The lesson for a student quiz request, after the access checks. */
  async function accessibleLesson(viewer: Viewer, lessonId: string, requireEnrollment: boolean) {
    const now = new Date();
    const lesson = await prisma.lesson.findUnique({
      where: { id: lessonId },
      select: lessonForAccessSelect,
    });
    const isAdmin = viewer.auth?.user.role === 'ADMIN';
    if (isAdmin && !requireEnrollment) {
      if (!lesson || lesson.archivedAt !== null) throw lessonNotFound();
      return lesson;
    }
    await assertCanAccessLesson(prisma, viewer, lesson, now);
    if (!lesson) throw lessonNotFound();
    if (!viewer.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Please log in to continue.');
    // Preview lessons are open to all, but quizzes record attempts: enrollment is required.
    const access = await getCourseAccess(prisma, viewer.auth.user.id, lesson.courseId, now);
    if (!access.ok) {
      throw new AppError(403, access.code, 'Enroll in this course to take its quizzes.');
    }
    return lesson;
  }

  async function publishedQuiz(lessonId: string) {
    const quiz = await prisma.quiz.findUnique({
      where: { lessonId },
      select: {
        id: true,
        title: true,
        passingPercent: true,
        maxAttempts: true,
        isPublished: true,
        questions: {
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            prompt: true,
            type: true,
            points: true,
            options: {
              orderBy: [{ position: 'asc' }, { id: 'asc' }],
              select: { id: true, text: true, isCorrect: true },
            },
          },
        },
      },
    });
    if (!quiz?.isPublished || quiz.questions.length === 0) throw quizNotFound();
    return quiz;
  }

  async function attemptStats(quizId: string, userId: string) {
    const [count, best, passed] = await Promise.all([
      prisma.quizAttempt.count({ where: { quizId, userId } }),
      prisma.quizAttempt.aggregate({ where: { quizId, userId }, _max: { scorePercent: true } }),
      prisma.quizAttempt.count({ where: { quizId, userId, passed: true } }),
    ]);
    return { count, best: best._max.scorePercent, passed: passed > 0 };
  }

  const remaining = (maxAttempts: number | null, used: number) =>
    maxAttempts === null ? null : Math.max(0, maxAttempts - used);

  return {
    /** 404 unless the `quizzes` feature is on (route guard). */
    ensureEnabled: () => assertFeatureEnabled(prisma, 'quizzes'),

    // ─────────────── Admin ───────────────

    /** GET /admin/lessons/:lessonId/quiz */
    async adminGet(lessonId: string): Promise<AdminQuiz> {
      await assertFeatureEnabled(prisma, 'quizzes');
      const row = await prisma.quiz.findUnique({ where: { lessonId }, select: adminQuizSelect });
      if (!row) throw quizNotFound();
      return toAdminQuiz(row);
    },

    /**
     * PUT /admin/lessons/:lessonId/quiz — creates or replaces the quiz (questions and options
     * matched by id). Answered questions/options cannot be removed (409 HAS_ATTEMPTS).
     */
    async adminUpsert(
      auth: AuthContext,
      lessonId: string,
      input: UpsertQuizInput,
      meta: RequestMeta,
    ): Promise<{ quiz: AdminQuiz; created: boolean }> {
      await assertFeatureEnabled(prisma, 'quizzes');
      const created = await runTransaction(prisma, async (tx) => {
        const lessons = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM lessons WHERE id = ${lessonId} AND archivedAt IS NULL FOR UPDATE`;
        if (lessons.length === 0) throw lessonNotFound();
        const existing = await tx.quiz.findUnique({
          where: { lessonId },
          select: {
            id: true,
            questions: { select: { id: true, options: { select: { id: true } } } },
          },
        });

        // Ids sent must be this quiz's own questions and options.
        const knownQuestions = new Map(
          (existing?.questions ?? []).map((question) => [
            question.id,
            new Set(question.options.map((option) => option.id)),
          ]),
        );
        const keptOptionIds = new Set<string>();
        input.questions.forEach((question, index) => {
          if (!question.id) return;
          const options = knownQuestions.get(question.id);
          if (!options) throw validationError(`questions.${index}.id`, 'Unknown question');
          question.options.forEach((option, optionIndex) => {
            if (!option.id) return;
            if (!options.has(option.id)) {
              throw validationError(
                `questions.${index}.options.${optionIndex}.id`,
                'Unknown option for this question',
              );
            }
            keptOptionIds.add(option.id);
          });
        });
        const keptQuestionIds = new Set(input.questions.flatMap((q) => (q.id ? [q.id] : [])));
        const removedQuestionIds = [...knownQuestions.keys()].filter(
          (id) => !keptQuestionIds.has(id),
        );
        const removedOptionIds = [...knownQuestions.entries()]
          .filter(([id]) => keptQuestionIds.has(id))
          .flatMap(([, options]) => [...options].filter((id) => !keptOptionIds.has(id)));
        if (removedQuestionIds.length > 0 || removedOptionIds.length > 0) {
          const answered = await tx.quizAnswer.count({
            where: {
              OR: [
                { questionId: { in: removedQuestionIds } },
                { optionId: { in: removedOptionIds } },
              ],
            },
          });
          if (answered > 0) {
            throw new AppError(
              409,
              'HAS_ATTEMPTS',
              'Students have answered some of the removed questions or options. Keep them, or unpublish the quiz instead.',
            );
          }
        }

        const fields = {
          title: input.title,
          passingPercent: input.passingPercent,
          maxAttempts: input.maxAttempts,
          isPublished: input.isPublished,
        };
        const quizId = existing
          ? (
              await tx.quiz.update({
                where: { id: existing.id },
                data: fields,
                select: { id: true },
              })
            ).id
          : (await tx.quiz.create({ data: { lessonId, ...fields }, select: { id: true } })).id;

        if (removedOptionIds.length > 0) {
          await tx.quizOption.deleteMany({ where: { id: { in: removedOptionIds } } });
        }
        if (removedQuestionIds.length > 0) {
          await tx.quizQuestion.deleteMany({ where: { id: { in: removedQuestionIds } } });
        }
        for (const [position, question] of input.questions.entries()) {
          const data = {
            prompt: question.prompt,
            type: question.type,
            points: question.points,
            position,
          };
          const questionId = question.id
            ? (
                await tx.quizQuestion.update({
                  where: { id: question.id },
                  data,
                  select: { id: true },
                })
              ).id
            : (await tx.quizQuestion.create({ data: { quizId, ...data }, select: { id: true } }))
                .id;
          for (const [optionPosition, option] of question.options.entries()) {
            const optionData = {
              text: option.text,
              isCorrect: option.isCorrect,
              position: optionPosition,
            };
            if (option.id) {
              await tx.quizOption.update({ where: { id: option.id }, data: optionData });
            } else {
              await tx.quizOption.create({ data: { questionId, ...optionData } });
            }
          }
        }
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: existing ? 'quiz.update' : 'quiz.create',
          entityType: 'Quiz',
          entityId: quizId,
          metadata: {
            lessonId,
            questions: input.questions.length,
            isPublished: input.isPublished,
          },
          meta,
        });
        return !existing;
      });
      const row = await prisma.quiz.findUniqueOrThrow({
        where: { lessonId },
        select: adminQuizSelect,
      });
      return { quiz: toAdminQuiz(row), created };
    },

    /** DELETE /admin/lessons/:lessonId/quiz — only while no student has attempted it. */
    async adminDelete(auth: AuthContext, lessonId: string, meta: RequestMeta): Promise<void> {
      await assertFeatureEnabled(prisma, 'quizzes');
      await runTransaction(prisma, async (tx) => {
        const quiz = await tx.quiz.findUnique({
          where: { lessonId },
          select: { id: true, _count: { select: { attempts: true } } },
        });
        if (!quiz) throw quizNotFound();
        if (quiz._count.attempts > 0) {
          throw new AppError(
            409,
            'HAS_ATTEMPTS',
            'Students have taken this quiz, so it cannot be deleted. Unpublish it instead.',
          );
        }
        await tx.quiz.delete({ where: { id: quiz.id } });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'quiz.delete',
          entityType: 'Quiz',
          entityId: quiz.id,
          metadata: { lessonId },
          meta,
        });
      });
    },

    // ─────────────── Student ───────────────

    /** GET /learn/lessons/:lessonId/quiz — questions and options, never the correct ones. */
    async studentGet(viewer: Viewer, lessonId: string): Promise<StudentQuiz> {
      await assertFeatureEnabled(prisma, 'quizzes');
      await accessibleLesson(viewer, lessonId, false);
      const quiz = await publishedQuiz(lessonId);
      const stats = viewer.auth
        ? await attemptStats(quiz.id, viewer.auth.user.id)
        : { count: 0, best: null, passed: false };
      return {
        id: quiz.id,
        lessonId,
        title: quiz.title,
        passingPercent: quiz.passingPercent,
        maxAttempts: quiz.maxAttempts,
        attemptsUsed: stats.count,
        attemptsRemaining: remaining(quiz.maxAttempts, stats.count),
        passed: stats.passed,
        bestScorePercent: stats.best,
        // Explicit projection: `isCorrect` is never copied.
        questions: quiz.questions.map((question) => ({
          id: question.id,
          prompt: question.prompt,
          type: question.type,
          points: question.points,
          options: question.options.map((option) => ({ id: option.id, text: option.text })),
        })),
      };
    },

    /** GET /learn/lessons/:lessonId/quiz/attempts — the student's attempts, newest first. */
    async listAttempts(viewer: Viewer, lessonId: string): Promise<QuizAttemptSummary[]> {
      await assertFeatureEnabled(prisma, 'quizzes');
      await accessibleLesson(viewer, lessonId, true);
      const quiz = await publishedQuiz(lessonId);
      const rows = await prisma.quizAttempt.findMany({
        where: { quizId: quiz.id, userId: viewer.auth?.user.id ?? '' },
        orderBy: { attemptNumber: 'desc' },
        select: attemptSummarySelect,
      });
      return rows.map(toSummary);
    },

    /** POST /learn/lessons/:lessonId/quiz/attempts — graded on the server at once. */
    async submitAttempt(
      auth: AuthContext,
      lessonId: string,
      input: SubmitQuizAttemptRequest,
    ): Promise<QuizAttemptResult> {
      await assertFeatureEnabled(prisma, 'quizzes');
      const viewer: Viewer = { auth, sessionRejected: false };
      const lesson = await accessibleLesson(viewer, lessonId, true);
      const quiz = await publishedQuiz(lessonId);
      const userId = auth.user.id;

      let grade: ReturnType<typeof gradeQuiz>;
      try {
        grade = gradeQuiz(quiz.questions, input.answers, quiz.passingPercent);
      } catch (err) {
        if (err instanceof AnswerError) throw validationError(err.path, err.message);
        throw err;
      }

      const now = new Date();
      let attempt: AttemptRow;
      try {
        attempt = await runTransaction(prisma, async (tx) => {
          const last = await tx.quizAttempt.aggregate({
            where: { quizId: quiz.id, userId },
            _max: { attemptNumber: true },
          });
          const used = last._max.attemptNumber ?? 0;
          if (quiz.maxAttempts !== null && used >= quiz.maxAttempts) {
            throw new AppError(
              409,
              'ATTEMPT_LIMIT_REACHED',
              'You have used all the attempts for this quiz.',
            );
          }
          // The unique (quiz, user, attemptNumber) makes a concurrent duplicate fail here.
          return tx.quizAttempt.create({
            data: {
              quizId: quiz.id,
              userId,
              attemptNumber: used + 1,
              startedAt: now,
              submittedAt: now,
              scorePercent: grade.scorePercent,
              passed: grade.passed,
              answers: {
                create: grade.questions.flatMap((question) =>
                  question.chosen.map((option) => ({
                    questionId: question.questionId,
                    optionId: option.id,
                    isCorrect: option.isCorrect,
                  })),
                ),
              },
            },
            select: attemptSummarySelect,
          });
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new AppError(409, 'CONFLICT', 'Another attempt was submitted at the same time.');
        }
        throw err;
      }

      // A progress row also keeps the lesson from being hard-deleted while attempts exist.
      await ensureProgressRow(prisma, userId, lessonId);
      if (grade.passed) {
        const updated = await prisma.lessonProgress.updateMany({
          where: { userId, lessonId, completed: false },
          data: { completed: true, completedAt: now },
        });
        if (updated.count > 0) await onLessonCompleted?.(userId, lesson.courseId);
      }
      const progress = await prisma.lessonProgress.findUnique({
        where: { userId_lessonId: { userId, lessonId } },
        select: { completed: true },
      });
      const lessonCompleted = progress?.completed ?? false;

      return {
        ...toSummary(attempt),
        questions: grade.questions.map((question) => ({
          questionId: question.questionId,
          correct: question.correct,
        })),
        lessonCompleted,
        courseProgressPercent: await coursePercent(prisma, userId, lesson.courseId),
        attemptsRemaining: remaining(quiz.maxAttempts, attempt.attemptNumber),
      };
    },
  };
}

export type QuizService = ReturnType<typeof createQuizService>;
