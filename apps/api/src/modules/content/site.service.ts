import type { Logger } from 'pino';
import {
  MAX_FEATURED_COURSES,
  SITE_DEFAULTS,
  SITE_SECTIONS,
  THUMBNAIL_WIDTHS,
  siteSectionSchemas,
  type updateSiteRequestSchema,
  type AdminSite,
  type PublicSite,
  type SiteContent,
  type SiteMedia,
  type SiteSection,
  type UpdateFeaturedCoursesRequest,
} from '@avp/shared';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import type { StorageProvider } from '../../providers/storage/index.js';
import { AppError } from '../../utils/app-error.js';
import { assertAcceptedImage, renderWebpVariants, type UploadedFile } from '../../utils/image.js';
import { recordAudit, type Db } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import {
  newSiteMediaBaseKey,
  thumbnailFields,
  thumbnailVariantKey,
} from '../courses/course-media.js';
import {
  publicCourseCardSelect,
  publicListWhere,
  toPublicCourseCard,
} from '../courses/public-projection.js';
import { getFeatureFlags } from '../settings/feature-flags.js';

// Website content settings (docs/API.md §4 GET /site, §8 GET/PUT /admin/site, POST
// /admin/media). Each section is one SiteSetting row `site.<section>`, validated by its Zod
// schema on write and again on read (a row that no longer parses falls back to the default, so
// a bad row can never break the home page). Featured courses live on the Course rows
// (isFeatured / featuredPosition), so a course that stops being PUBLISHED + PUBLIC disappears
// from the public list by itself.

export interface SiteServiceDeps {
  prisma: PrismaClient;
  storage: StorageProvider;
  logger: Logger;
}

const settingKey = (section: SiteSection) => `site.${section}`;
const SITE_KEYS = SITE_SECTIONS.map(settingKey);

interface LoadedContent {
  content: SiteContent;
  updatedAt: Record<SiteSection, string | null>;
}

async function loadContent(db: Db, logger: Logger): Promise<LoadedContent> {
  const rows = await db.siteSetting.findMany({
    where: { key: { in: SITE_KEYS } },
    select: { key: true, value: true, updatedAt: true },
  });
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const content = { ...SITE_DEFAULTS } as Record<SiteSection, unknown>;
  const updatedAt = {} as Record<SiteSection, string | null>;
  for (const section of SITE_SECTIONS) {
    const row = byKey.get(settingKey(section));
    updatedAt[section] = row ? row.updatedAt.toISOString() : null;
    if (!row) continue;
    const parsed = (siteSectionSchemas[section] as z.ZodType).safeParse(row.value);
    if (parsed.success) content[section] = parsed.data;
    else logger.warn({ key: settingKey(section) }, 'Stored site setting is invalid; using default');
  }
  return { content: content as SiteContent, updatedAt };
}

export function createSiteService({ prisma, storage, logger }: SiteServiceDeps) {
  const imageUrl = (key: string | null) => thumbnailFields(storage, key).thumbnailUrl;

  /** Featured, listed courses as catalogue cards, in display order (one query). */
  async function featuredPublicCourses() {
    const rows = await prisma.course.findMany({
      where: { isFeatured: true, ...publicListWhere },
      orderBy: [
        { featuredPosition: { sort: 'asc', nulls: 'last' } },
        { publishedAt: 'desc' },
        { id: 'desc' },
      ],
      select: publicCourseCardSelect,
      take: MAX_FEATURED_COURSES,
    });
    return rows.map((row) => toPublicCourseCard(storage, row));
  }

  async function getAdminSite(): Promise<AdminSite> {
    const [{ content, updatedAt }, featured] = await Promise.all([
      loadContent(prisma, logger),
      prisma.course.findMany({
        where: { isFeatured: true },
        orderBy: [
          { featuredPosition: { sort: 'asc', nulls: 'last' } },
          { publishedAt: 'desc' },
          { id: 'desc' },
        ],
        select: { id: true, title: true, slug: true, status: true, visibility: true },
      }),
    ]);
    return {
      content,
      images: {
        heroImageUrl: imageUrl(content.hero.imageKey),
        ogImageUrl: imageUrl(content.seo.ogImageKey),
      },
      featuredCourses: featured.map((course) => ({
        ...course,
        shownPublicly:
          course.status === publicListWhere.status &&
          course.visibility === publicListWhere.visibility,
      })),
      updatedAt,
    };
  }

  return {
    /** GET /site — website content only; platform settings never appear here. */
    async getPublicSite(): Promise<PublicSite> {
      const [{ content }, featuredCourses, flags] = await Promise.all([
        loadContent(prisma, logger),
        featuredPublicCourses(),
        getFeatureFlags(prisma),
      ]);
      const hero = thumbnailFields(storage, content.hero.imageKey);
      return {
        brand: content.brand,
        hero: {
          title: content.hero.title,
          description: content.hero.description,
          imageAlt: content.hero.imageAlt,
          ctaLabel: content.hero.ctaLabel,
          ctaHref: content.hero.ctaHref,
          imageUrl: hero.thumbnailUrl,
          imageSrcSet: hero.thumbnailSrcSet,
        },
        benefits: content.benefits,
        howItWorks: content.howItWorks,
        faqs: content.faqs,
        footer: content.footer,
        contact: content.contact,
        social: content.social,
        seo: {
          defaultTitle: content.seo.defaultTitle,
          titleSuffix: content.seo.titleSuffix,
          defaultDescription: content.seo.defaultDescription,
          ogImageUrl: imageUrl(content.seo.ogImageKey),
        },
        // Only the flags the web app needs; other platform settings are never public.
        features: { quizzes: flags.quizzes, certificates: flags.certificates },
        featuredCourseIds: featuredCourses.map((course) => course.id),
        featuredCourses,
      };
    },

    /** GET /admin/site */
    getAdminSite,

    /** PUT /admin/site — each section sent is replaced whole (validated by its schema). */
    async updateSite(
      auth: AuthContext,
      parsed: z.output<typeof updateSiteRequestSchema>,
      meta: RequestMeta,
    ): Promise<AdminSite> {
      const sections = SITE_SECTIONS.filter((section) => parsed[section] !== undefined);
      await runTransaction(prisma, async (tx) => {
        for (const section of sections) {
          const value = parsed[section] as Prisma.InputJsonValue;
          const key = settingKey(section);
          await tx.siteSetting.upsert({
            where: { key },
            create: { key, value, updatedById: auth.user.id },
            update: { value, updatedById: auth.user.id },
          });
        }
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'site.update',
          entityType: 'SiteSetting',
          metadata: { sections },
          meta,
        });
      });
      return getAdminSite();
    },

    /**
     * PUT /admin/site/featured-courses — the full ordered list. Every course must be PUBLISHED
     * and PUBLIC now (400 naming the offending entries); all others stop being featured.
     */
    async setFeaturedCourses(
      auth: AuthContext,
      input: UpdateFeaturedCoursesRequest,
      meta: RequestMeta,
    ): Promise<AdminSite> {
      await runTransaction(prisma, async (tx) => {
        const courses = await tx.course.findMany({
          where: { id: { in: input.courseIds } },
          select: { id: true, status: true, visibility: true },
        });
        const byId = new Map(courses.map((course) => [course.id, course]));
        const problems = input.courseIds.flatMap((id, index) => {
          const course = byId.get(id);
          if (!course) return [{ path: `courseIds.${index}`, message: 'Course not found' }];
          if (
            course.status !== publicListWhere.status ||
            course.visibility !== publicListWhere.visibility
          ) {
            return [
              {
                path: `courseIds.${index}`,
                message: 'Only published, public courses can be featured',
              },
            ];
          }
          return [];
        });
        if (problems.length > 0) {
          throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', problems);
        }
        await tx.course.updateMany({
          where: { isFeatured: true, id: { notIn: input.courseIds } },
          data: { isFeatured: false, featuredPosition: null },
        });
        for (const [position, id] of input.courseIds.entries()) {
          await tx.course.update({
            where: { id },
            data: { isFeatured: true, featuredPosition: position },
          });
        }
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'site.featured_courses_update',
          entityType: 'SiteSetting',
          metadata: { courseIds: input.courseIds },
          meta,
        });
      });
      return getAdminSite();
    },

    /**
     * POST /admin/media — a site image (hero, OG image, testimonial avatar). Checked by magic
     * bytes, re-encoded to WebP at the thumbnail widths (metadata stripped). The returned `key`
     * is what settings and testimonials store. Unused uploads are not tracked (small files).
     */
    async uploadMedia(
      auth: AuthContext,
      file: UploadedFile,
      meta: RequestMeta,
    ): Promise<SiteMedia> {
      assertAcceptedImage(file);
      const variants = await renderWebpVariants(file.buffer, THUMBNAIL_WIDTHS);
      const key = newSiteMediaBaseKey();
      await Promise.all(
        variants.map((variant) =>
          storage.put(thumbnailVariantKey(key, variant.width), variant.body, {
            contentType: 'image/webp',
          }),
        ),
      );
      await recordAudit(prisma, {
        actorUserId: auth.user.id,
        action: 'site.media_upload',
        entityType: 'SiteMedia',
        entityId: key,
        metadata: { sizeBytes: file.buffer.length },
        meta,
      });
      const fields = thumbnailFields(storage, key);
      return { key, url: fields.thumbnailUrl ?? '', srcSet: fields.thumbnailSrcSet ?? '' };
    },
  };
}

export type SiteService = ReturnType<typeof createSiteService>;
