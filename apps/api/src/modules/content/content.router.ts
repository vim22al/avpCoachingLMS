import { Router, type Request } from 'express';
import {
  adminLeadListQuerySchema,
  adminTestimonialListQuerySchema,
  contactRequestSchema,
  createPageRequestSchema,
  createTestimonialRequestSchema,
  FEATURE_FLAGS_WITH_UI,
  leadRequestSchema,
  publicTestimonialQuerySchema,
  reorderTestimonialsRequestSchema,
  THUMBNAIL_FIELD_NAME,
  THUMBNAIL_MAX_BYTES,
  updateAdminSettingsRequestSchema,
  updateFeaturedCoursesRequestSchema,
  updateSiteRequestSchema,
  updateTestimonialRequestSchema,
  upsertPageRequestSchema,
  type AdminLeadListResponse,
  type AdminPage,
  type AdminPageListItem,
  type AdminSettings,
  type AdminSettingsResponse,
  type AdminSite,
  type AdminTestimonial,
  type AdminTestimonialListResponse,
  type PublicPage,
  type PublicSite,
  type PublicTestimonial,
  type SiteMedia,
} from '@avp/shared';
import { authOf } from '../../middleware/auth-guards.js';
import { allowPublicCaching } from '../../middleware/public-cache.js';
import { publicFormLimiter, type RateLimitConfig } from '../../middleware/rate-limit.js';
import { singleFileUpload } from '../../middleware/upload.js';
import { AppError } from '../../utils/app-error.js';
import { requestMeta } from '../../utils/request-meta.js';
import { paramId } from '../courses/course-helpers.js';
import type { SettingsService } from '../settings/settings.service.js';
import type { FormsService } from './forms.service.js';
import type { PageService } from './pages.service.js';
import type { SiteService } from './site.service.js';
import type { TestimonialService } from './testimonials.service.js';

// Website content routes (docs/API.md §4 and §8 "Content"). Public GETs are identical for every
// visitor and opt in to short public caching; public forms are rate-limited per IP
// (docs/SECURITY.md §11: 5 / hour) with separate buckets for contact and leads.

const testimonialId = (req: Request) => paramId(req, 'testimonialId', 'Testimonial');
const leadId = (req: Request) => paramId(req, 'leadId', 'Lead');

// ─────────────── Public ───────────────

/** /site */
export function createPublicSiteRouter(siteService: SiteService): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    const body: { data: PublicSite } = { data: await siteService.getPublicSite() };
    allowPublicCaching(req, res);
    res.json(body);
  });
  return router;
}

/** /pages */
export function createPublicPagesRouter(pageService: PageService): Router {
  const router = Router();
  router.get('/:slug', async (req, res) => {
    const body: { data: PublicPage } = { data: await pageService.getPublic(req.params.slug) };
    allowPublicCaching(req, res);
    res.json(body);
  });
  return router;
}

/** /testimonials */
export function createPublicTestimonialsRouter(testimonialService: TestimonialService): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    const query = publicTestimonialQuerySchema.parse(req.query);
    const body: { data: PublicTestimonial[] } = {
      data: await testimonialService.listPublic(query),
    };
    allowPublicCaching(req, res);
    res.json(body);
  });
  return router;
}

/** POST /leads and POST /contact (204 always on valid input, honeypot included). */
export function createPublicFormsRouter(formsService: FormsService, rateLimit: RateLimitConfig) {
  const router = Router();
  router.post('/leads', publicFormLimiter(rateLimit, 'leads:ip'), async (req, res) => {
    const input = leadRequestSchema.parse(req.body);
    await formsService.submitLead(input, requestMeta(req));
    res.status(204).end();
  });
  router.post('/contact', publicFormLimiter(rateLimit, 'contact:ip'), async (req, res) => {
    const input = contactRequestSchema.parse(req.body);
    await formsService.submitContact(req.auth ?? null, input, requestMeta(req));
    res.status(204).end();
  });
  return router;
}

// ─────────────── Admin ───────────────

/** /admin/site */
export function createAdminSiteRouter(siteService: SiteService): Router {
  const router = Router();
  const send = (data: AdminSite): { data: AdminSite } => ({ data });

  router.get('/', async (_req, res) => {
    res.json(send(await siteService.getAdminSite()));
  });

  router.put('/', async (req, res) => {
    const input = updateSiteRequestSchema.parse(req.body);
    res.json(send(await siteService.updateSite(authOf(req), input, requestMeta(req))));
  });

  router.put('/featured-courses', async (req, res) => {
    const input = updateFeaturedCoursesRequestSchema.parse(req.body);
    res.json(send(await siteService.setFeaturedCourses(authOf(req), input, requestMeta(req))));
  });

  return router;
}

/** /admin/media — site images (hero, OG image, testimonial avatars). */
export function createAdminMediaRouter(siteService: SiteService): Router {
  const router = Router();
  router.post(
    '/',
    singleFileUpload(THUMBNAIL_FIELD_NAME, THUMBNAIL_MAX_BYTES),
    async (req, res) => {
      if (!req.file) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Choose an image to upload.', [
          { path: THUMBNAIL_FIELD_NAME, message: 'Choose an image to upload' },
        ]);
      }
      const body: { data: SiteMedia } = {
        data: await siteService.uploadMedia(authOf(req), req.file, requestMeta(req)),
      };
      res.status(201).json(body);
    },
  );
  return router;
}

/** /admin/pages */
export function createAdminPagesRouter(pageService: PageService): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const body: { data: AdminPageListItem[] } = { data: await pageService.adminList() };
    res.json(body);
  });

  // Create-only: 409 CONFLICT when the slug exists, so two admins cannot overwrite each other.
  router.post('/', async (req, res) => {
    const { slug, ...input } = createPageRequestSchema.parse(req.body);
    const body: { data: AdminPage } = {
      data: await pageService.create(authOf(req), slug, input, requestMeta(req)),
    };
    res.status(201).json(body);
  });

  router.get('/:slug', async (req, res) => {
    const body: { data: AdminPage } = { data: await pageService.adminGet(req.params.slug) };
    res.json(body);
  });

  router.put('/:slug', async (req, res) => {
    const slug = pageService.parseSlug(req.params.slug);
    const input = upsertPageRequestSchema.parse(req.body);
    const result = await pageService.upsert(authOf(req), slug, input, requestMeta(req));
    const body: { data: AdminPage } = { data: result.page };
    res.status(result.created ? 201 : 200).json(body);
  });

  router.delete('/:slug', async (req, res) => {
    await pageService.remove(authOf(req), req.params.slug, requestMeta(req));
    res.status(204).end();
  });

  return router;
}

/** /admin/testimonials */
export function createAdminTestimonialsRouter(testimonialService: TestimonialService): Router {
  const router = Router();
  const send = (data: AdminTestimonial): { data: AdminTestimonial } => ({ data });

  router.get('/', async (req, res) => {
    const query = adminTestimonialListQuerySchema.parse(req.query);
    const body: AdminTestimonialListResponse = await testimonialService.adminList(query);
    res.json(body);
  });

  router.post('/', async (req, res) => {
    const input = createTestimonialRequestSchema.parse(req.body);
    res
      .status(201)
      .json(send(await testimonialService.create(authOf(req), input, requestMeta(req))));
  });

  // Declared before '/:testimonialId' routes; 'order' is not a UUID, so it never collides.
  router.put('/order', async (req, res) => {
    const input = reorderTestimonialsRequestSchema.parse(req.body);
    const body: { data: AdminTestimonial[] } = {
      data: await testimonialService.reorder(authOf(req), input, requestMeta(req)),
    };
    res.json(body);
  });

  router.get('/:testimonialId', async (req, res) => {
    res.json(send(await testimonialService.get(testimonialId(req))));
  });

  router.patch('/:testimonialId', async (req, res) => {
    const id = testimonialId(req);
    const input = updateTestimonialRequestSchema.parse(req.body);
    res.json(send(await testimonialService.update(authOf(req), id, input, requestMeta(req))));
  });

  router.delete('/:testimonialId', async (req, res) => {
    await testimonialService.remove(authOf(req), testimonialId(req), requestMeta(req));
    res.status(204).end();
  });

  return router;
}

/** /admin/leads */
export function createAdminLeadsRouter(formsService: FormsService): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const query = adminLeadListQuerySchema.parse(req.query);
    const body: AdminLeadListResponse = await formsService.listLeads(query);
    res.json(body);
  });

  router.delete('/:leadId', async (req, res) => {
    await formsService.deleteLead(authOf(req), leadId(req), requestMeta(req));
    res.status(204).end();
  });

  return router;
}

/** /admin/settings */
export function createAdminSettingsRouter(settingsService: SettingsService): Router {
  const router = Router();

  // Tells the admin UI which flags switch on something visible (the rest are stored only).
  const send = (settings: AdminSettings): { data: AdminSettingsResponse } => ({
    data: { ...settings, featureFlagsWithUi: [...FEATURE_FLAGS_WITH_UI] },
  });

  router.get('/', async (_req, res) => {
    res.json(send(await settingsService.get()));
  });

  router.patch('/', async (req, res) => {
    const input = updateAdminSettingsRequestSchema.parse(req.body);
    res.json(send(await settingsService.update(authOf(req), input, requestMeta(req))));
  });

  return router;
}
