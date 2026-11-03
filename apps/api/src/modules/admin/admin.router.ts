import { Router } from 'express';
import { adminOverviewQuerySchema, type AdminOverview } from '@avp/shared';
import { requireRole } from '../../middleware/auth-guards.js';
import { createAdminAuditLogsRouter, type AuditLogService } from '../audit/audit-log.service.js';
import {
  createAdminLeadsRouter,
  createAdminMediaRouter,
  createAdminPagesRouter,
  createAdminSettingsRouter,
  createAdminSiteRouter,
  createAdminTestimonialsRouter,
} from '../content/content.router.js';
import type { FormsService } from '../content/forms.service.js';
import type { PageService } from '../content/pages.service.js';
import type { SiteService } from '../content/site.service.js';
import type { TestimonialService } from '../content/testimonials.service.js';
import type { CategoryService } from '../courses/categories.service.js';
import {
  createAdminCategoriesRouter,
  createAdminCoursesRouter,
  createAdminLessonsRouter,
  createAdminSectionsRouter,
} from '../courses/courses.admin.router.js';
import type { CourseService } from '../courses/courses.service.js';
import type { CurriculumService } from '../courses/curriculum.service.js';
import { createAdminEnrollmentsRouter } from '../enrollments/enrollments.router.js';
import type { EnrollmentService } from '../enrollments/enrollments.service.js';
import type { AdminOrdersService } from '../payments/admin-orders.service.js';
import type { CouponService } from '../payments/coupons.service.js';
import {
  createAdminCouponsRouter,
  createAdminExportsRouter,
  createAdminOrdersRouter,
  createAdminPaymentsRouter,
} from '../payments/payments.router.js';
import type { PaymentService } from '../payments/payments.service.js';
import type { SettingsService } from '../settings/settings.service.js';
import { createAdminSupportRouter } from '../support/support-admin.router.js';
import type { SupportAdminService } from '../support/support-admin.service.js';
import { createAdminStudentsRouter } from '../users/students.router.js';
import type { StudentService } from '../users/students.service.js';
import type { OverviewService } from './overview.service.js';
import { createAdminReportsRouter } from './reports.router.js';
import type { ReportsService } from './reports.service.js';
import { createAdminCertificatesRouter } from '../certificates/certificates.router.js';
import type { CertificateService } from '../certificates/certificates.service.js';
import { createAdminAnnouncementsRouter } from '../notifications/notifications.router.js';
import type { NotificationService } from '../notifications/notifications.service.js';
import { createAdminQuizRouter } from '../quizzes/quizzes.router.js';
import type { QuizService } from '../quizzes/quizzes.service.js';
import {
  createAdminLessonResourcesRouter,
  createAdminResourcesRouter,
} from '../resources/resources.router.js';
import type { ResourceService } from '../resources/resources.service.js';
import type { PlaybackService } from '../videos/playback.service.js';
import {
  createAdminLessonPreviewRouter,
  createAdminVideosRouter,
} from '../videos/videos.router.js';
import type { VideoService } from '../videos/videos.service.js';

/**
 * Every router built here, and every sub-router mounted through `mountAdminRouter`, with its
 * mount path. The admin enumeration test walks these to hit every admin route as an anonymous
 * visitor and as a student (docs/SECURITY.md §5), so new admin routes are covered automatically.
 */
export const adminRouterRegistry = {
  roots: new WeakSet<Router>(),
  mounts: new WeakMap<Router, string>(),
};

/**
 * Mounts an admin sub-router (e.g. `/courses`). Always use this instead of `router.use(path, …)`
 * so the enumeration test knows the path.
 */
export function mountAdminRouter(parent: Router, path: `/${string}`, child: Router): void {
  adminRouterRegistry.mounts.set(child, path);
  parent.use(path, child);
}

export interface AdminRouterDeps {
  categoryService: CategoryService;
  courseService: CourseService;
  curriculumService: CurriculumService;
  videoService: VideoService;
  playbackService: PlaybackService;
  enrollmentService: EnrollmentService;
  resourceService: ResourceService;
  couponService: CouponService;
  adminOrdersService: AdminOrdersService;
  paymentService: PaymentService;
  overviewService: OverviewService;
  studentService: StudentService;
  siteService: SiteService;
  pageService: PageService;
  testimonialService: TestimonialService;
  formsService: FormsService;
  settingsService: SettingsService;
  supportAdminService: SupportAdminService;
  auditLogService: AuditLogService;
  reportsService: ReportsService;
  notificationService: NotificationService;
  quizService: QuizService;
  certificateService: CertificateService;
  /** Largest lesson resource upload (RESOURCE_MAX_MB). */
  resourceMaxBytes: number;
}

/** /api/v1/admin — the role check runs once, first, for every path below it. */
export function createAdminRouter({
  categoryService,
  courseService,
  curriculumService,
  videoService,
  playbackService,
  enrollmentService,
  resourceService,
  couponService,
  adminOrdersService,
  paymentService,
  overviewService,
  studentService,
  siteService,
  pageService,
  testimonialService,
  formsService,
  settingsService,
  supportAdminService,
  auditLogService,
  reportsService,
  notificationService,
  quizService,
  certificateService,
  resourceMaxBytes,
}: AdminRouterDeps): Router {
  const router = Router();
  adminRouterRegistry.roots.add(router);
  router.use(requireRole('ADMIN'));

  // Lets the admin UI confirm access.
  router.get('/ping', (_req, res) => {
    res.json({ data: { ok: true } });
  });

  // KPIs per docs/PRD.md §5 (overview.service.ts documents each definition).
  router.get('/overview', async (req, res) => {
    const query = adminOverviewQuerySchema.parse(req.query);
    const body: { data: AdminOverview } = { data: await overviewService.getOverview(query) };
    res.json(body);
  });

  mountAdminRouter(router, '/categories', createAdminCategoriesRouter(categoryService));
  mountAdminRouter(router, '/courses', createAdminCoursesRouter(courseService, curriculumService));
  mountAdminRouter(router, '/sections', createAdminSectionsRouter(curriculumService));
  mountAdminRouter(router, '/lessons', createAdminLessonsRouter(curriculumService));
  mountAdminRouter(router, '/lessons', createAdminLessonPreviewRouter(playbackService));
  mountAdminRouter(router, '/videos', createAdminVideosRouter(videoService, playbackService));
  mountAdminRouter(
    router,
    '/lessons',
    createAdminLessonResourcesRouter(resourceService, resourceMaxBytes),
  );
  mountAdminRouter(router, '/resources', createAdminResourcesRouter(resourceService));
  mountAdminRouter(router, '/enrollments', createAdminEnrollmentsRouter(enrollmentService));
  mountAdminRouter(router, '/orders', createAdminOrdersRouter(adminOrdersService));
  mountAdminRouter(
    router,
    '/payments',
    createAdminPaymentsRouter(adminOrdersService, paymentService),
  );
  mountAdminRouter(router, '/coupons', createAdminCouponsRouter(couponService));
  mountAdminRouter(router, '/exports', createAdminExportsRouter(adminOrdersService));
  mountAdminRouter(router, '/students', createAdminStudentsRouter(studentService));
  mountAdminRouter(router, '/site', createAdminSiteRouter(siteService));
  mountAdminRouter(router, '/media', createAdminMediaRouter(siteService));
  mountAdminRouter(router, '/pages', createAdminPagesRouter(pageService));
  mountAdminRouter(router, '/testimonials', createAdminTestimonialsRouter(testimonialService));
  mountAdminRouter(router, '/leads', createAdminLeadsRouter(formsService));
  mountAdminRouter(router, '/settings', createAdminSettingsRouter(settingsService));
  mountAdminRouter(router, '/support', createAdminSupportRouter(supportAdminService));
  mountAdminRouter(router, '/audit-logs', createAdminAuditLogsRouter(auditLogService));
  mountAdminRouter(router, '/reports', createAdminReportsRouter(reportsService));
  mountAdminRouter(router, '/announcements', createAdminAnnouncementsRouter(notificationService));
  mountAdminRouter(router, '/lessons', createAdminQuizRouter(quizService));
  mountAdminRouter(router, '/certificates', createAdminCertificatesRouter(certificateService));

  return router;
}
