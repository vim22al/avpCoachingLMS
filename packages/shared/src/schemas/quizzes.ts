import { z } from 'zod';
import { idSchema } from './courses.js';

// Lesson quizzes (PRD §4.14, docs/API.md §9), behind the `quizzes` feature flag: every route
// answers 404 while the flag is off. Grading happens on the server only; the student view never
// contains which options are correct, before or after grading (a result says per question
// whether the answer was right, not what the right answer was).
//
// Scoring: a question scores its `points` when the chosen options are exactly its correct
// options (all-or-nothing, also for MULTIPLE). scorePercent = floor(earned × 100 ÷ total);
// passed when earned × 100 ≥ passingPercent × total. Passing marks the lesson complete.

export const QUIZ_QUESTION_TYPES = ['SINGLE', 'MULTIPLE'] as const;
export type QuizQuestionType = (typeof QUIZ_QUESTION_TYPES)[number];

export const QUIZ_MAX_QUESTIONS = 100;
export const QUIZ_MIN_OPTIONS = 2;
export const QUIZ_MAX_OPTIONS = 10;

const text = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} can be at most ${max} characters`);

export const quizOptionInputSchema = z
  .object({
    /** Existing option to keep (omit for a new option). */
    id: idSchema.optional(),
    text: text('Option text', 500),
    isCorrect: z.boolean(),
  })
  .strict();
export type QuizOptionInput = z.infer<typeof quizOptionInputSchema>;

export const quizQuestionInputSchema = z
  .object({
    /** Existing question to keep (omit for a new question). */
    id: idSchema.optional(),
    prompt: text('Question', 2000),
    type: z.enum(QUIZ_QUESTION_TYPES).default('SINGLE'),
    points: z.number().int().min(1).max(100).default(1),
    options: z
      .array(quizOptionInputSchema)
      .min(QUIZ_MIN_OPTIONS, `Give at least ${QUIZ_MIN_OPTIONS} options`)
      .max(QUIZ_MAX_OPTIONS, `At most ${QUIZ_MAX_OPTIONS} options`),
  })
  .strict()
  .superRefine((question, ctx) => {
    const correct = question.options.filter((option) => option.isCorrect).length;
    if (question.type === 'SINGLE' && correct !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'A single-choice question needs exactly one correct option',
      });
    }
    if (question.type === 'MULTIPLE' && correct < 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Mark at least one option as correct',
      });
    }
    const ids = question.options.flatMap((option) => (option.id ? [option.id] : []));
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'Repeated option id' });
    }
  });
export type QuizQuestionInput = z.input<typeof quizQuestionInputSchema>;

/**
 * PUT /admin/lessons/:lessonId/quiz — creates or replaces the lesson's quiz. Questions and
 * options are matched by `id`: listed ones are updated (in the order given), new ones created,
 * missing ones deleted. Questions or options that students have already answered cannot be
 * deleted (409 HAS_ATTEMPTS): unpublish the quiz or keep them.
 */
export const upsertQuizRequestSchema = z
  .object({
    title: text('Title', 200),
    passingPercent: z.number().int().min(1).max(100),
    /** Null = unlimited attempts. */
    maxAttempts: z.number().int().min(1).max(100).nullable().default(null),
    isPublished: z.boolean().default(false),
    questions: z
      .array(quizQuestionInputSchema)
      .max(QUIZ_MAX_QUESTIONS, `At most ${QUIZ_MAX_QUESTIONS} questions`),
  })
  .strict()
  .superRefine((quiz, ctx) => {
    if (quiz.isPublished && quiz.questions.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['questions'],
        message: 'Add at least one question before publishing',
      });
    }
    const ids = quiz.questions.flatMap((question) => (question.id ? [question.id] : []));
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['questions'], message: 'Repeated question id' });
    }
  });
export type UpsertQuizRequest = z.input<typeof upsertQuizRequestSchema>;

/** GET/PUT /admin/lessons/:lessonId/quiz — the full quiz including the correct options. */
export interface AdminQuiz {
  id: string;
  lessonId: string;
  title: string;
  passingPercent: number;
  maxAttempts: number | null;
  isPublished: boolean;
  questions: {
    id: string;
    prompt: string;
    type: QuizQuestionType;
    points: number;
    options: { id: string; text: string; isCorrect: boolean }[];
  }[];
  /** Submitted attempts by all students. */
  attemptCount: number;
  createdAt: string;
  updatedAt: string;
}

/** GET /learn/lessons/:lessonId/quiz — never contains which options are correct. */
export const studentQuizSchema = z.object({
  id: z.string(),
  lessonId: z.string(),
  title: z.string(),
  passingPercent: z.number().int(),
  maxAttempts: z.number().int().nullable(),
  /** Attempts the student has used, and how many are left (null = unlimited). */
  attemptsUsed: z.number().int(),
  attemptsRemaining: z.number().int().nullable(),
  /** True once any attempt passed. */
  passed: z.boolean(),
  bestScorePercent: z.number().int().nullable(),
  questions: z.array(
    z.object({
      id: z.string(),
      prompt: z.string(),
      type: z.enum(QUIZ_QUESTION_TYPES),
      points: z.number().int(),
      options: z.array(z.object({ id: z.string(), text: z.string() })),
    }),
  ),
});
export type StudentQuiz = z.infer<typeof studentQuizSchema>;

/**
 * POST /learn/lessons/:lessonId/quiz/attempts → 201, graded at once. Unanswered questions score
 * zero. A SINGLE question takes exactly one option.
 */
export const submitQuizAttemptRequestSchema = z
  .object({
    answers: z
      .array(
        z
          .object({
            questionId: idSchema,
            optionIds: z.array(idSchema).min(1).max(QUIZ_MAX_OPTIONS),
          })
          .strict(),
      )
      .max(QUIZ_MAX_QUESTIONS),
  })
  .strict();
export type SubmitQuizAttemptRequest = z.infer<typeof submitQuizAttemptRequestSchema>;

export const quizAttemptSummarySchema = z.object({
  id: z.string(),
  attemptNumber: z.number().int(),
  scorePercent: z.number().int(),
  passed: z.boolean(),
  submittedAt: z.string(),
});
export type QuizAttemptSummary = z.infer<typeof quizAttemptSummarySchema>;

export const quizAttemptResultSchema = quizAttemptSummarySchema.extend({
  /** Per question: whether the chosen options were exactly right (no correct answers shown). */
  questions: z.array(z.object({ questionId: z.string(), correct: z.boolean() })),
  /** True when this pass marked the lesson complete (or it already was). */
  lessonCompleted: z.boolean(),
  courseProgressPercent: z.number().int().min(0).max(100),
  attemptsRemaining: z.number().int().nullable(),
});
export type QuizAttemptResult = z.infer<typeof quizAttemptResultSchema>;

/** GET /learn/lessons/:lessonId/quiz/attempts — the student's own attempts, newest first. */
export interface QuizAttemptListResponse {
  data: QuizAttemptSummary[];
}
