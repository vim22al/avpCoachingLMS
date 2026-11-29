import cors from 'cors';
import express, { type Express, type RequestHandler } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { API_BASE_PATH } from '@avp/shared';
import type { Env } from './config/env.js';
import { errorSerializer } from './config/logger.js';
import type { PrismaClient } from './lib/prisma.js';
import { csrfProtection } from './middleware/csrf.js';
import { apiNotFound, errorHandler } from './middleware/error-handler.js';
import { untrustedProxyWarning } from './middleware/proxy-check.js';
import {
  globalApiLimiters,
  ipFloodLimiter,
  pageLimiter,
  type RateLimitConfig,
} from './middleware/rate-limit.js';
import { requestLogger } from './middleware/request-logger.js';
import { sessionLoader } from './middleware/session.js';
import { createSeoFilesRouter, createWebAppRouter } from './middleware/web-app.js';
import { createAccountRouter } from './modules/account/account.router.js';
import { createAccountService } from './modules/account/account.service.js';
import { createAdminRouter } from './modules/admin/admin.router.js';
import { createAuthRouter } from './modules/auth/auth.router.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { createAuthCookies } from './modules/auth/cookies.js';
import { createRecoveryService } from './modules/auth/recovery.service.js';
import { createOverviewService } from './modules/admin/overview.service.js';
import { createReportsService } from './modules/admin/reports.service.js';
import {
  createMyCertificatesRouter,
  createPublicCertificatesRouter,
} from './modules/certificates/certificates.router.js';
import { createCertificateService } from './modules/certificates/certificates.service.js';
import { createNotificationService } from './modules/notifications/notifications.service.js';
import { createLearnQuizRouter } from './modules/quizzes/quizzes.router.js';
import { createQuizService } from './modules/quizzes/quizzes.service.js';
import { createSeoService } from './modules/seo/seo.service.js';
import { createAuditLogService } from './modules/audit/audit-log.service.js';
import {
  createPublicFormsRouter,
  createPublicPagesRouter,
  createPublicSiteRouter,
  createPublicTestimonialsRouter,
} from './modules/content/content.router.js';
import { createFormsService } from './modules/content/forms.service.js';
import { createPageService } from './modules/content/pages.service.js';
import { createSiteService } from './modules/content/site.service.js';
import { createTestimonialService } from './modules/content/testimonials.service.js';
import {
  createPublicCategoriesRouter,
  createPublicCoursesRouter,
} from './modules/courses/catalogue.router.js';
import { createCatalogueService } from './modules/courses/catalogue.service.js';
import { createCategoryService } from './modules/courses/categories.service.js';
import { createCourseService } from './modules/courses/courses.service.js';
import { createCurriculumService } from './modules/courses/curriculum.service.js';
import { createEmailService } from './modules/email/email.service.js';
import { createEnrollmentService } from './modules/enrollments/enrollments.service.js';
import { createHealthRouter } from './modules/health/health.router.js';
import {
  createLearningRouter,
  createMeLearningRouter,
  PROGRESS_BEACON_PATH,
  PROGRESS_BEACON_PATTERN,
} from './modules/learning/learning.router.js';
import { createLearningService } from './modules/learning/learning.service.js';
import { createMediaRouter } from './modules/media/media.router.js';
import { createMyOrdersService } from './modules/orders/my-orders.service.js';
import { createAdminOrdersService } from './modules/payments/admin-orders.service.js';
import { createCheckoutService } from './modules/payments/checkout.service.js';
import { createCouponService } from './modules/payments/coupons.service.js';
import {
  createCheckoutRouter,
  createPaymentWebhooksRouter,
} from './modules/payments/payments.router.js';
import { createPaymentService } from './modules/payments/payments.service.js';
import { createResourceService } from './modules/resources/resources.service.js';
import { createSettingsService } from './modules/settings/settings.service.js';
import { createSupportAdminService } from './modules/support/support-admin.service.js';
import { createSupportService } from './modules/support/support.service.js';
import { createStudentService } from './modules/users/students.service.js';
import { createPlaybackService } from './modules/videos/playback.service.js';
import { createLearnRouter, createWebhooksRouter } from './modules/videos/videos.router.js';
import { createVideoService } from './modules/videos/videos.service.js';
import type { EmailProvider } from './providers/email/index.js';
import type { PaymentGateway } from './providers/payment/index.js';
import type { StorageProvider } from './providers/storage/index.js';
import type { VideoProvider } from './providers/video/index.js';

export interface AppDeps {
  env: Env;
  logger: Logger;
  prisma: PrismaClient;
  emailProvider: EmailProvider;
  storage: StorageProvider;
  videoProvider: VideoProvider;
  paymentGateway: PaymentGateway;
  checkDatabase: () => Promise<void>;
}

export function createApp({
  env,
  logger,
  prisma,
  emailProvider,
  storage,
  videoProvider,
  paymentGateway,
  checkDatabase,
}: AppDeps): Express {
  const app = express();
  const isProduction = env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  if (isProduction && env.TRUST_PROXY_HOPS === 0) app.use(untrustedProxyWarning(logger));

  const rateLimit: RateLimitConfig = { enabled: env.RATE_LIMIT_ENABLED };
  const cookies = createAuthCookies(env);
  const emailService = createEmailService({ prisma, provider: emailProvider, logger, env });
  const authService = createAuthService({ prisma, emailService, logger, env });
  const recoveryService = createRecoveryService({ prisma, emailService, logger, env });
  const accountService = createAccountService({ prisma, emailService, logger });
  const categoryService = createCategoryService({ prisma });
  const courseService = createCourseService({ prisma, storage, logger });
  const curriculumService = createCurriculumService({ prisma, storage, logger });
  const catalogueService = createCatalogueService({ prisma, storage });
  const videoService = createVideoService({ prisma, provider: videoProvider, logger, env });
  const playbackService = createPlaybackService({ prisma, provider: videoProvider, logger, env });
  const enrollmentService = createEnrollmentService({ prisma, logger });
  const myOrdersService = createMyOrdersService({ prisma });
  const supportService = createSupportService({ prisma });
  const resourceService = createResourceService({ prisma, storage, logger });
  const couponService = createCouponService({ prisma });
  const paymentService = createPaymentService({
    prisma,
    gateway: paymentGateway,
    logger,
    emailService,
    env,
  });
  const checkoutService = createCheckoutService({
    prisma,
    gateway: paymentGateway,
    payments: paymentService,
    logger,
    env,
  });
  const adminOrdersService = createAdminOrdersService({ prisma });
  const overviewService = createOverviewService({ prisma });
  const studentService = createStudentService({ prisma, recoveryService, authService });
  const siteService = createSiteService({ prisma, storage, logger });
  const pageService = createPageService({ prisma });
  const testimonialService = createTestimonialService({ prisma, storage });
  const formsService = createFormsService({ prisma, logger });
  const settingsService = createSettingsService({ prisma });
  const supportAdminService = createSupportAdminService({ prisma, emailService, logger, env });
  const auditLogService = createAuditLogService({ prisma });
  const reportsService = createReportsService({ prisma });
  const notificationService = createNotificationService({ prisma, logger });
  const certificateService = createCertificateService({ prisma, logger });
  // Completing a lesson can complete the course: issue its certificate (flag-gated inside).
  const onLessonCompleted = async (userId: string, courseId: string) => {
    try {
      await certificateService.issueIfComplete(userId, courseId);
    } catch (err) {
      logger.error({ err, userId, courseId }, 'Certificate issue failed');
    }
  };
  const quizService = createQuizService({ prisma, onLessonCompleted });
  const seoService = createSeoService({ prisma, storage, siteService, appUrl: env.APP_URL });
  const learningService = createLearningService({
    prisma,
    storage,
    myOrders: myOrdersService,
    support: supportService,
    onLessonCompleted,
  });

  app.use(requestLogger(logger, errorSerializer(env)));
  app.use(
    helmet({
      // Hosts from docs/SECURITY.md §10: Razorpay Checkout.js (script + its iframes and
      // telemetry), the YouTube IFrame Player API, Cloudflare Stream's player SDK and iframes.
      contentSecurityPolicy: {
        directives: {
          scriptSrc: [
            "'self'",
            'https://checkout.razorpay.com',
            'https://www.youtube.com',
            'https://embed.cloudflarestream.com',
          ],
          frameSrc: [
            "'self'",
            'https://api.razorpay.com',
            'https://checkout.razorpay.com',
            'https://www.youtube-nocookie.com',
            'https://www.youtube.com',
            ...(env.CLOUDFLARE_STREAM_CUSTOMER_CODE
              ? [`https://customer-${env.CLOUDFLARE_STREAM_CUSTOMER_CODE}.cloudflarestream.com`]
              : []),
          ],
          imgSrc: ["'self'", 'data:', 'https://i.ytimg.com', 'https://*.cloudflarestream.com'],
          // tus uploads go straight from the admin's browser to Cloudflare.
          connectSrc: [
            "'self'",
            'https://*.cloudflarestream.com',
            'https://*.videodelivery.net',
            'https://lumberjack.razorpay.com',
          ],
          // Nothing frames our pages (docs/SECURITY.md §10); helmet's default is 'self'.
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: isProduction ? [] : null,
        },
      },
      // Legacy twin of frame-ancestors for browsers without CSP level 2.
      xFrameOptions: { action: 'deny' },
      // includeSubDomains only once the owner confirms every subdomain serves https (§10).
      strictTransportSecurity: isProduction
        ? { maxAge: 31_536_000, includeSubDomains: env.HSTS_INCLUDE_SUBDOMAINS }
        : false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  const api = express.Router();
  if (env.CORS_ALLOWED_ORIGINS.length > 0) {
    api.use(
      cors({
        origin: env.CORS_ALLOWED_ORIGINS,
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Request-Id'],
        exposedHeaders: ['X-Request-Id'],
        maxAge: 600,
      }),
    );
  }
  // Private by default; public, cacheable endpoints opt in explicitly.
  const noStore: RequestHandler = (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  };
  api.use(noStore);
  // Flood guard: one counter per IP, shared by the API router and the media route, checked
  // before the session lookup so a flood never reaches the database.
  const floodGuard = ipFloodLimiter(rateLimit);
  api.use(floodGuard);
  // Webhooks read the raw body for their signature checks, so they come before the JSON parser,
  // the session loader and CSRF protection (the signature replaces both).
  api.use('/webhooks', createWebhooksRouter(videoProvider, videoService, logger));
  api.use('/webhooks', createPaymentWebhooksRouter(paymentGateway, paymentService, logger));
  // navigator.sendBeacon progress reports arrive as text/plain JSON (CSRF token in the body).
  api.post(PROGRESS_BEACON_PATH, express.text({ type: 'text/plain', limit: '2kb' }));
  api.use(express.json({ limit: '100kb' }));
  api.use(sessionLoader(prisma, cookies));
  // The global limit counts signed-in requests per user, so students behind one IP (a
  // classroom, a mobile network) do not share a bucket; anonymous requests count per IP.
  api.use(globalApiLimiters(rateLimit));
  api.use(
    csrfProtection({
      secret: env.SESSION_SECRET,
      cookies,
      allowedOrigins: [new URL(env.APP_URL).origin, ...env.CORS_ALLOWED_ORIGINS],
      beaconPaths: [PROGRESS_BEACON_PATTERN],
    }),
  );

  api.use('/health', createHealthRouter({ checkDatabase }));
  api.use(
    '/auth',
    createAuthRouter({
      authService,
      recoveryService,
      cookies,
      logger,
      csrfSecret: env.SESSION_SECRET,
      rateLimit,
    }),
  );
  api.use('/me', createAccountRouter({ accountService, cookies, rateLimit }));
  api.use(
    '/me',
    createMeLearningRouter({
      learningService,
      enrollmentService,
      myOrdersService,
      supportService,
      rateLimit,
    }),
  );
  api.use('/me', createMyCertificatesRouter(certificateService));
  api.use('/certificates', createPublicCertificatesRouter(certificateService));
  api.use('/courses', createPublicCoursesRouter(catalogueService));
  api.use('/categories', createPublicCategoriesRouter(catalogueService));
  api.use('/site', createPublicSiteRouter(siteService));
  api.use('/pages', createPublicPagesRouter(pageService));
  api.use('/testimonials', createPublicTestimonialsRouter(testimonialService));
  api.use(createPublicFormsRouter(formsService, rateLimit));
  api.use(
    '/checkout',
    createCheckoutRouter({
      checkoutService,
      rateLimit,
      mockGateway: paymentGateway.name === 'mock' && !isProduction,
    }),
  );
  api.use('/learn', createLearnRouter(playbackService, rateLimit));
  api.use('/learn', createLearningRouter({ learningService, enrollmentService, resourceService }));
  api.use('/learn', createLearnQuizRouter(quizService, rateLimit));
  api.use(
    '/admin',
    createAdminRouter({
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
      resourceMaxBytes: env.RESOURCE_MAX_MB * 1024 * 1024,
    }),
  );
  api.use(apiNotFound);

  // Public images (course thumbnails) with long-lived cache headers; mounted before the API
  // router so the API router's handlers do not apply. Every request under /media ends here
  // (unknown files → 404) and counts against the per-IP flood guard only (no session is loaded
  // here, and a class opening the catalogue together loads many thumbnails). Errors and 429s
  // stay `no-store`; only a served file switches to long-lived caching.
  app.use(`${API_BASE_PATH}/media`, noStore, floodGuard, createMediaRouter(storage));
  app.use(API_BASE_PATH, api);

  // /sitemap.xml and /robots.txt at the site root (docs/ARCHITECTURE.md §10). Pages and the
  // sitemap query the database, so they have their own per-IP limit (static files do not count).
  const pageLimit = pageLimiter(rateLimit);
  app.use(createSeoFilesRouter(seoService, pageLimit));
  if (env.WEB_DIST_DIR) {
    app.use(createWebAppRouter({ distDir: env.WEB_DIST_DIR, seo: seoService, pageLimit }));
  }

  app.use(errorHandler);
  return app;
}
