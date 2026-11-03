import { Router, type Request } from 'express';
import {
  submitQuizAttemptRequestSchema,
  upsertQuizRequestSchema,
  type AdminQuiz,
  type QuizAttemptListResponse,
  type QuizAttemptResult,
  type StudentQuiz,
} from '@avp/shared';
import { authOf, requireAuth } from '../../middleware/auth-guards.js';
import { perUserLimiter, type RateLimitConfig } from '../../middleware/rate-limit.js';
import { requestMeta } from '../../utils/request-meta.js';
import { paramId } from '../courses/course-helpers.js';
import type { Viewer } from '../learning/access.service.js';
import { featureGate } from '../settings/feature-flags.js';
import type { QuizService } from './quizzes.service.js';

// Quiz routes (docs/API.md §9). The `quizzes` flag is checked first: while it is off every
// route answers 404, to anyone.

const lessonId = (req: Request) => paramId(req, 'lessonId', 'Lesson');
const viewerOf = (req: Request): Viewer => ({
  auth: req.auth ?? null,
  sessionRejected: req.sessionRejected === true,
});

/** /learn — the student side. */
export function createLearnQuizRouter(quizService: QuizService, rateLimit: RateLimitConfig) {
  const router = Router();
  const gate = featureGate(quizService.ensureEnabled);
  // Generous: a student retakes a quiz a few times, never dozens of times a minute.
  const attemptLimiter = perUserLimiter(rateLimit, 'quiz-attempts', 30, 10 * 60_000);

  router.get('/lessons/:lessonId/quiz', gate, async (req, res) => {
    const body: { data: StudentQuiz } = {
      data: await quizService.studentGet(viewerOf(req), lessonId(req)),
    };
    res.json(body);
  });

  router.get('/lessons/:lessonId/quiz/attempts', gate, requireAuth, async (req, res) => {
    const body: QuizAttemptListResponse = {
      data: await quizService.listAttempts(viewerOf(req), lessonId(req)),
    };
    res.json(body);
  });

  router.post(
    '/lessons/:lessonId/quiz/attempts',
    gate,
    requireAuth,
    attemptLimiter,
    async (req, res) => {
      const id = lessonId(req);
      const input = submitQuizAttemptRequestSchema.parse(req.body);
      const body: { data: QuizAttemptResult } = {
        data: await quizService.submitAttempt(authOf(req), id, input),
      };
      res.status(201).json(body);
    },
  );
  return router;
}

/** /admin/lessons/:lessonId/quiz */
export function createAdminQuizRouter(quizService: QuizService): Router {
  const router = Router();
  router.get('/:lessonId/quiz', async (req, res) => {
    const body: { data: AdminQuiz } = { data: await quizService.adminGet(lessonId(req)) };
    res.json(body);
  });
  router.put('/:lessonId/quiz', async (req, res) => {
    const id = lessonId(req);
    await quizService.ensureEnabled();
    const input = upsertQuizRequestSchema.parse(req.body);
    const { quiz, created } = await quizService.adminUpsert(
      authOf(req),
      id,
      input,
      requestMeta(req),
    );
    const body: { data: AdminQuiz } = { data: quiz };
    res.status(created ? 201 : 200).json(body);
  });
  router.delete('/:lessonId/quiz', async (req, res) => {
    await quizService.adminDelete(authOf(req), lessonId(req), requestMeta(req));
    res.status(204).end();
  });
  return router;
}
