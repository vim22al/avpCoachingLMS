import { pipeline } from 'node:stream/promises';
import { Router, type Request } from 'express';
import {
  createSupportTicketRequestSchema,
  lessonProgressRequestSchema,
  myOrderListQuerySchema,
  myTicketListQuerySchema,
  supportMessageRequestSchema,
  type CompleteLessonResponse,
  type CourseAccessResponse,
  type DashboardResponse,
  type EnrollFreeResponse,
  type LearnCourse,
  type LearnLesson,
  type LessonProgressResponse,
  type MyCourse,
  type SupportTicketDetail,
} from '@avp/shared';
import { authOf, requireAuth, requireVerified } from '../../middleware/auth-guards.js';
import { perUserLimiter, type RateLimitConfig } from '../../middleware/rate-limit.js';
import { requestMeta } from '../../utils/request-meta.js';
import { paramId } from '../courses/course-helpers.js';
import type { EnrollmentService } from '../enrollments/enrollments.service.js';
import type { MyOrdersService } from '../orders/my-orders.service.js';
import type { ResourceService } from '../resources/resources.service.js';
import type { SupportService } from '../support/support.service.js';
import type { Viewer } from './access.service.js';
import type { LearningService } from './learning.service.js';

// docs/API.md §5 (learning) and the student's account extras under /me. No route accepts a
// user id: everything is scoped to the session user, and other students' records answer 404.

const HOUR = 60 * 60_000;

const courseId = (req: Request) => paramId(req, 'courseId', 'Course');
const lessonId = (req: Request) => paramId(req, 'lessonId', 'Lesson');
const resourceId = (req: Request) => paramId(req, 'resourceId', 'Resource');
const ticketId = (req: Request) => paramId(req, 'ticketId', 'Ticket');

const viewerOf = (req: Request): Viewer => ({
  auth: req.auth ?? null,
  sessionRejected: req.sessionRejected === true,
});

/**
 * Path of the sendBeacon progress report, relative to /api/v1. `navigator.sendBeacon` always
 * POSTs and cannot set headers, so it sends `text/plain` JSON with the CSRF token in the body
 * (middleware/csrf.ts explains why that is safe). Only this path accepts that form.
 */
export const PROGRESS_BEACON_PATH = '/learn/lessons/:lessonId/progress/beacon';
export const PROGRESS_BEACON_PATTERN = /^\/learn\/lessons\/[^/]+\/progress\/beacon$/;

export interface LearningRouterDeps {
  learningService: LearningService;
  enrollmentService: EnrollmentService;
  resourceService: ResourceService;
}

/** /learn — the player and enrollment. */
export function createLearningRouter({
  learningService,
  enrollmentService,
  resourceService,
}: LearningRouterDeps): Router {
  const router = Router();

  router.post('/courses/:courseId/enroll-free', requireVerified, async (req, res) => {
    const body: { data: EnrollFreeResponse } = {
      data: {
        enrollment: await enrollmentService.enrollFree(
          authOf(req),
          courseId(req),
          requestMeta(req),
        ),
      },
    };
    res.status(201).json(body);
  });

  router.get('/courses/:courseId', requireAuth, async (req, res) => {
    const body: { data: LearnCourse } = {
      data: await learningService.course(authOf(req), courseId(req)),
    };
    res.json(body);
  });

  // `optional`: preview lessons are public.
  router.get('/lessons/:lessonId', async (req, res) => {
    const body: { data: LearnLesson } = {
      data: await learningService.lesson(viewerOf(req), lessonId(req)),
    };
    res.json(body);
  });

  router.put('/lessons/:lessonId/progress', requireAuth, async (req, res) => {
    const id = lessonId(req);
    const input = lessonProgressRequestSchema.parse(req.body);
    const body: { data: LessonProgressResponse } = {
      data: await learningService.reportProgress(authOf(req), id, input),
    };
    res.json(body);
  });

  // sendBeacon variant (pagehide): same rules, nobody reads the answer.
  router.post('/lessons/:lessonId/progress/beacon', requireAuth, async (req, res) => {
    const id = lessonId(req);
    const input = lessonProgressRequestSchema.parse(req.body);
    await learningService.reportProgress(authOf(req), id, input);
    res.status(204).end();
  });

  router.post('/lessons/:lessonId/complete', requireAuth, async (req, res) => {
    const body: { data: CompleteLessonResponse } = {
      data: await learningService.completeTextLesson(authOf(req), lessonId(req)),
    };
    res.json(body);
  });

  // `optional`: files of preview lessons are public, like the lesson itself.
  router.get('/resources/:resourceId/download', async (req, res) => {
    const download = await resourceService.download(viewerOf(req), resourceId(req));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (download.kind === 'redirect') {
      res.redirect(302, download.url);
      return;
    }
    res.setHeader('Content-Type', download.contentType);
    res.setHeader('Content-Disposition', download.contentDisposition);
    // Even if a browser ignored `attachment`, the file could run no script.
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    if (download.sizeBytes !== null) res.setHeader('Content-Length', String(download.sizeBytes));
    try {
      await pipeline(download.body, res);
    } catch (err) {
      // The client went away or the read failed mid-file; the response is already started.
      req.log.warn({ err }, 'Resource download interrupted');
    }
  });

  return router;
}

export interface MeLearningRouterDeps {
  learningService: LearningService;
  enrollmentService: EnrollmentService;
  myOrdersService: MyOrdersService;
  supportService: SupportService;
  rateLimit: RateLimitConfig;
}

/** /me — dashboard, courses, purchase history and support tickets (`student` access). */
export function createMeLearningRouter({
  learningService,
  enrollmentService,
  myOrdersService,
  supportService,
  rateLimit,
}: MeLearningRouterDeps): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/dashboard', async (req, res) => {
    const body: { data: DashboardResponse } = {
      data: await learningService.dashboard(authOf(req)),
    };
    res.json(body);
  });

  router.get('/courses', async (req, res) => {
    const body: { data: MyCourse[] } = { data: await learningService.myCourses(authOf(req)) };
    res.json(body);
  });

  router.get('/courses/:courseId/access', async (req, res) => {
    const body: { data: CourseAccessResponse } = {
      data: await enrollmentService.courseAccess(authOf(req), courseId(req)),
    };
    res.json(body);
  });

  router.get('/orders', async (req, res) => {
    const query = myOrderListQuerySchema.parse(req.query);
    res.json(await myOrdersService.list(authOf(req), query));
  });

  const ticketBody = (data: SupportTicketDetail): { data: SupportTicketDetail } => ({ data });

  router.get('/support-tickets', async (req, res) => {
    const query = myTicketListQuerySchema.parse(req.query);
    res.json(await supportService.list(authOf(req), query));
  });

  router.post(
    '/support-tickets',
    perUserLimiter(rateLimit, 'support-ticket:user', 5, HOUR),
    async (req, res) => {
      const input = createSupportTicketRequestSchema.parse(req.body);
      res.status(201).json(ticketBody(await supportService.create(authOf(req), input)));
    },
  );

  router.get('/support-tickets/:ticketId', async (req, res) => {
    res.json(ticketBody(await supportService.get(authOf(req), ticketId(req))));
  });

  router.post(
    '/support-tickets/:ticketId/messages',
    perUserLimiter(rateLimit, 'support-message:user', 30, HOUR),
    async (req, res) => {
      const id = ticketId(req);
      const input = supportMessageRequestSchema.parse(req.body);
      res.status(201).json(ticketBody(await supportService.addMessage(authOf(req), id, input)));
    },
  );

  return router;
}
