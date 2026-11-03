import { z } from 'zod';
import { COURSE_STATUSES, COURSE_VISIBILITIES } from '../constants/enums.js';
import { emailSchema, personNameSchema, phoneSchema } from './auth.js';
import {
  idSchema,
  publicCourseCardSchema,
  RICH_TEXT_MAX_LENGTH,
  SEO_DESCRIPTION_MAX_LENGTH,
  SEO_TITLE_MAX_LENGTH,
} from './courses.js';
import type { PaginationMeta } from './pagination.js';
import { paginationQuerySchema } from './pagination.js';

// Website content (docs/PRD.md §4.1, docs/API.md §4 and §8 "Content"): site settings, CMS pages,
// testimonials, site images and the public contact / lead forms. Lengths mirror the database.

// ─────────────── Building blocks ───────────────

function requiredText(label: string, max: number) {
  return z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);
}

/** Optional plain text stored as '' when blank. */
function optionalText(label: string, max: number) {
  return z.string().trim().max(max, `${label} must be at most ${max} characters`).default('');
}

/**
 * Site images uploaded through POST /admin/media are stored by base key `site/<uuid>`; the
 * server turns a key into URLs (WebP at the thumbnail widths). Nothing else is accepted, so a
 * setting can never point the site at a foreign image host.
 */
export const SITE_MEDIA_KEY_PATTERN =
  /^site\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const siteMediaKeySchema = z
  .string()
  .trim()
  .regex(SITE_MEDIA_KEY_PATTERN, 'Upload the image first (POST /admin/media)');

const optionalMediaKey = siteMediaKeySchema.nullable().default(null);

/** A link on the site: a path on this site (`/courses`), an https URL or a mailto: address. */
const SAFE_HREF = /^(?:\/(?!\/)[^\s]*|https:\/\/[^\s/]+[^\s]*|mailto:[^\s@]+@[^\s@]+)$/i;
export const siteHrefSchema = z
  .string()
  .trim()
  .max(500, 'Link must be at most 500 characters')
  .regex(SAFE_HREF, 'Use a path like /courses, an https:// link or mailto:');

const httpsUrlSchema = z
  .string()
  .trim()
  .max(500, 'Link must be at most 500 characters')
  .regex(/^https:\/\/[^\s/]+[^\s]*$/i, 'Use an https:// link');

// ─────────────── Site settings (public website content) ───────────────

export const SITE_FAQ_MAX_ITEMS = 20;
export const SITE_LIST_MAX_ITEMS = 8;
export const SITE_FOOTER_MAX_LINKS = 12;
export const SITE_SOCIAL_MAX_LINKS = 10;
export const SOCIAL_PLATFORMS = [
  'facebook',
  'instagram',
  'x',
  'youtube',
  'linkedin',
  'telegram',
  'whatsapp',
  'website',
] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

/** Brand placeholder until the owner decides name, domain and logo (open decision D2). */
export const siteBrandSchema = z
  .object({
    name: requiredText('Brand name', 60),
    tagline: optionalText('Tagline', 160),
  })
  .strict();

export const siteHeroSchema = z
  .object({
    title: requiredText('Title', 120),
    description: optionalText('Description', 400),
    imageKey: optionalMediaKey,
    imageAlt: optionalText('Image description', 160),
    ctaLabel: optionalText('Button text', 40),
    ctaHref: z.union([siteHrefSchema, z.literal('')]).default(''),
  })
  .strict()
  .refine((hero) => (hero.ctaLabel === '') === (hero.ctaHref === ''), {
    path: ['ctaHref'],
    message: 'Give the button both a text and a link (or neither)',
  });

const titledItemSchema = z
  .object({
    title: requiredText('Title', 80),
    description: optionalText('Description', 300),
  })
  .strict();

/**
 * One FAQ entry. Both fields are plain text, not HTML: the server stores them as typed and the
 * web app renders them as text (line breaks kept), never through SafeHtml.
 */
export const siteFaqSchema = z
  .object({
    question: requiredText('Question', 200),
    answer: requiredText('Answer', 2000),
  })
  .strict();

const siteLinkSchema = z
  .object({ label: requiredText('Label', 40), href: siteHrefSchema })
  .strict();

export const siteFooterSchema = z
  .object({
    text: optionalText('Footer text', 300),
    links: z
      .array(siteLinkSchema)
      .max(SITE_FOOTER_MAX_LINKS, `At most ${SITE_FOOTER_MAX_LINKS} links`)
      .default([]),
  })
  .strict();

export const siteContactSchema = z
  .object({
    email: z.union([emailSchema, z.literal('')]).default(''),
    phone: z.union([phoneSchema, z.literal('')]).default(''),
    address: optionalText('Address', 300),
    hours: optionalText('Opening hours', 120),
  })
  .strict();

export const siteSocialLinkSchema = z
  .object({ platform: z.enum(SOCIAL_PLATFORMS), url: httpsUrlSchema })
  .strict();

export const siteSeoSchema = z
  .object({
    defaultTitle: optionalText('Default title', SEO_TITLE_MAX_LENGTH),
    /** Appended to page titles, e.g. " | AVP Learning". */
    titleSuffix: optionalText('Title suffix', 40),
    defaultDescription: optionalText('Default description', SEO_DESCRIPTION_MAX_LENGTH),
    ogImageKey: optionalMediaKey,
  })
  .strict();

/**
 * One Zod schema per stored section. Each section is one SiteSetting row with key
 * `site.<section>`; a section is always written whole.
 */
export const siteSectionSchemas = {
  brand: siteBrandSchema,
  hero: siteHeroSchema,
  benefits: z
    .array(titledItemSchema)
    .max(SITE_LIST_MAX_ITEMS, `At most ${SITE_LIST_MAX_ITEMS} items`),
  howItWorks: z
    .array(titledItemSchema)
    .max(SITE_LIST_MAX_ITEMS, `At most ${SITE_LIST_MAX_ITEMS} steps`),
  faqs: z.array(siteFaqSchema).max(SITE_FAQ_MAX_ITEMS, `At most ${SITE_FAQ_MAX_ITEMS} FAQs`),
  footer: siteFooterSchema,
  contact: siteContactSchema,
  social: z
    .array(siteSocialLinkSchema)
    .max(SITE_SOCIAL_MAX_LINKS, `At most ${SITE_SOCIAL_MAX_LINKS} links`),
  seo: siteSeoSchema,
} as const;
export type SiteSection = keyof typeof siteSectionSchemas;
export const SITE_SECTIONS = Object.keys(siteSectionSchemas) as SiteSection[];

export type SiteContent = { [K in SiteSection]: z.output<(typeof siteSectionSchemas)[K]> };

/** What a fresh install shows (placeholder brand per D2) until the admin edits it. */
export const SITE_DEFAULTS: SiteContent = {
  brand: { name: 'AVP Learning', tagline: 'Learn practical skills at your own pace.' },
  hero: {
    title: 'Learn practical skills at your own pace',
    description: 'Recorded video courses you can watch on your phone or laptop.',
    imageKey: null,
    imageAlt: '',
    ctaLabel: 'Browse courses',
    ctaHref: '/courses',
  },
  benefits: [],
  howItWorks: [],
  faqs: [],
  footer: { text: '', links: [] },
  contact: { email: '', phone: '', address: '', hours: '' },
  social: [],
  seo: { defaultTitle: '', titleSuffix: '', defaultDescription: '', ogImageKey: null },
};

/** PUT /admin/site — any subset of sections; each one given is replaced whole. */
export const updateSiteRequestSchema = z
  .object({
    brand: siteSectionSchemas.brand,
    hero: siteSectionSchemas.hero,
    benefits: siteSectionSchemas.benefits,
    howItWorks: siteSectionSchemas.howItWorks,
    faqs: siteSectionSchemas.faqs,
    footer: siteSectionSchemas.footer,
    contact: siteSectionSchemas.contact,
    social: siteSectionSchemas.social,
    seo: siteSectionSchemas.seo,
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'Send at least one section');
export type UpdateSiteRequest = z.input<typeof updateSiteRequestSchema>;

export const MAX_FEATURED_COURSES = 12;

/** PUT /admin/site/featured-courses — display order; each must be PUBLISHED and PUBLIC. */
export const updateFeaturedCoursesRequestSchema = z
  .object({
    courseIds: z
      .array(idSchema)
      .max(MAX_FEATURED_COURSES, `At most ${MAX_FEATURED_COURSES} featured courses`)
      .refine((ids) => new Set(ids).size === ids.length, 'A course is listed twice'),
  })
  .strict();
export type UpdateFeaturedCoursesRequest = z.infer<typeof updateFeaturedCoursesRequestSchema>;

const imageFieldsSchema = {
  imageUrl: z.string().nullable(),
  imageSrcSet: z.string().nullable(),
};

/** GET /site — public projection (no settings other than website content). */
export const publicSiteSchema = z.object({
  brand: z.object({ name: z.string(), tagline: z.string() }),
  hero: z.object({
    title: z.string(),
    description: z.string(),
    imageAlt: z.string(),
    ctaLabel: z.string(),
    ctaHref: z.string(),
    ...imageFieldsSchema,
  }),
  benefits: z.array(z.object({ title: z.string(), description: z.string() })),
  howItWorks: z.array(z.object({ title: z.string(), description: z.string() })),
  faqs: z.array(z.object({ question: z.string(), answer: z.string() })),
  footer: z.object({
    text: z.string(),
    links: z.array(z.object({ label: z.string(), href: z.string() })),
  }),
  contact: z.object({
    email: z.string(),
    phone: z.string(),
    address: z.string(),
    hours: z.string(),
  }),
  social: z.array(z.object({ platform: z.enum(SOCIAL_PLATFORMS), url: z.string() })),
  seo: z.object({
    defaultTitle: z.string(),
    titleSuffix: z.string(),
    defaultDescription: z.string(),
    ogImageUrl: z.string().nullable(),
  }),
  /**
   * Which optional (P2) features are switched on (admin settings), so the web app can show their
   * pages and links. Optional in the type only for older clients; the API always sends it.
   */
  features: z.object({ quizzes: z.boolean(), certificates: z.boolean() }).optional(),
  /** Featured, listed course ids in display order. */
  featuredCourseIds: z.array(z.string()),
  /**
   * The same featured courses as `featuredCourseIds`, as full catalogue cards in display order,
   * so the home page needs no extra /courses request. Optional in the type only for older
   * clients; the API always sends it.
   */
  featuredCourses: z.array(publicCourseCardSchema).optional(),
});
export type PublicSite = z.infer<typeof publicSiteSchema>;

export const adminFeaturedCourseSchema = z.object({
  id: z.string(),
  title: z.string(),
  slug: z.string(),
  status: z.enum(COURSE_STATUSES),
  visibility: z.enum(COURSE_VISIBILITIES),
  /** False when the course is no longer PUBLISHED + PUBLIC (then it is hidden publicly). */
  shownPublicly: z.boolean(),
});
export type AdminFeaturedCourse = z.infer<typeof adminFeaturedCourseSchema>;

/** GET/PUT /admin/site — stored content plus image previews and the featured course list. */
export interface AdminSite {
  content: SiteContent;
  images: { heroImageUrl: string | null; ogImageUrl: string | null };
  featuredCourses: AdminFeaturedCourse[];
  /** Last change per section (null = never edited, defaults shown). */
  updatedAt: Record<SiteSection, string | null>;
}

// ─────────────── Site images ───────────────

/** POST /admin/media (multipart `file`, PNG/JPEG/WebP ≤ 5 MB) → 201. */
export const siteMediaSchema = z.object({
  key: z.string(),
  url: z.string(),
  srcSet: z.string(),
});
export type SiteMedia = z.infer<typeof siteMediaSchema>;

// ─────────────── CMS pages ───────────────

export const PAGE_SLUG_MAX_LENGTH = 80;
export const PAGE_TITLE_MAX_LENGTH = 200;
/** Pages the site links to; the admin UI offers these even before they exist. */
export const STANDARD_PAGE_SLUGS = [
  'about',
  'contact',
  'privacy',
  'terms',
  'refund-policy',
  'support',
] as const;

export const pageSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, 'Slug must be at least 2 characters')
  .max(PAGE_SLUG_MAX_LENGTH, `Slug must be at most ${PAGE_SLUG_MAX_LENGTH} characters`)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens');

const clearable = (label: string, max: number) =>
  z
    .union([z.string().trim().max(max, `${label} must be at most ${max} characters`), z.null()])
    .optional()
    .transform((value) => (value === undefined ? undefined : value || null));

/** PUT /admin/pages/:slug — creates or replaces the page. HTML is sanitized by the server. */
export const upsertPageRequestSchema = z
  .object({
    title: requiredText('Title', PAGE_TITLE_MAX_LENGTH),
    bodyHtml: z
      .string()
      .max(RICH_TEXT_MAX_LENGTH, `Text must be at most ${RICH_TEXT_MAX_LENGTH} characters`),
    seoTitle: clearable('SEO title', SEO_TITLE_MAX_LENGTH),
    seoDescription: clearable('SEO description', SEO_DESCRIPTION_MAX_LENGTH),
    isPublished: z.boolean(),
  })
  .strict();
export type UpsertPageRequest = z.input<typeof upsertPageRequestSchema>;

/**
 * POST /admin/pages — creates a new page only: 409 CONFLICT when the slug is already taken
 * (PUT /admin/pages/:slug stays the create-or-replace call).
 */
export const createPageRequestSchema = upsertPageRequestSchema
  .extend({ slug: pageSlugSchema })
  .strict();
export type CreatePageRequest = z.input<typeof createPageRequestSchema>;

export const adminPageSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  bodyHtml: z.string(),
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
  isPublished: z.boolean(),
  updatedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminPage = z.infer<typeof adminPageSchema>;

export const adminPageListItemSchema = adminPageSchema.omit({ bodyHtml: true });
export type AdminPageListItem = z.infer<typeof adminPageListItemSchema>;

/** GET /pages/:slug — published pages only. */
export const publicPageSchema = z.object({
  slug: z.string(),
  title: z.string(),
  bodyHtml: z.string(),
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
  updatedAt: z.string(),
});
export type PublicPage = z.infer<typeof publicPageSchema>;

// ─────────────── Testimonials ───────────────

export const TESTIMONIAL_QUOTE_MAX_LENGTH = 1000;
export const MAX_TESTIMONIALS = 200;

const testimonialFields = {
  authorName: requiredText('Name', 120),
  authorTitle: clearable('Title', 120),
  quote: requiredText('Quote', TESTIMONIAL_QUOTE_MAX_LENGTH),
  avatarKey: siteMediaKeySchema.nullable().optional(),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  courseId: idSchema.nullable().optional(),
  isPublished: z.boolean().optional(),
};

/** POST /admin/testimonials — added at the end of the order. */
export const createTestimonialRequestSchema = z.object(testimonialFields).strict();
export type CreateTestimonialRequest = z.input<typeof createTestimonialRequestSchema>;

/** PATCH /admin/testimonials/:testimonialId — only the fields sent change. */
export const updateTestimonialRequestSchema = z
  .object({
    ...testimonialFields,
    authorName: testimonialFields.authorName.optional(),
    quote: testimonialFields.quote.optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'Send at least one field');
export type UpdateTestimonialRequest = z.input<typeof updateTestimonialRequestSchema>;

/** PUT /admin/testimonials/order — every testimonial id exactly once, in display order. */
export const reorderTestimonialsRequestSchema = z
  .object({ testimonialIds: z.array(idSchema).max(MAX_TESTIMONIALS) })
  .strict();
export type ReorderTestimonialsRequest = z.infer<typeof reorderTestimonialsRequestSchema>;

export const adminTestimonialListQuerySchema = paginationQuerySchema
  .extend({
    courseId: idSchema.optional(),
    isPublished: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
  })
  .strict();
export type AdminTestimonialListQuery = z.infer<typeof adminTestimonialListQuerySchema>;

export const adminTestimonialSchema = z.object({
  id: z.string(),
  authorName: z.string(),
  authorTitle: z.string().nullable(),
  quote: z.string(),
  avatarKey: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  rating: z.number().int().nullable(),
  course: z.object({ id: z.string(), title: z.string(), slug: z.string() }).nullable(),
  isPublished: z.boolean(),
  position: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminTestimonial = z.infer<typeof adminTestimonialSchema>;

export interface AdminTestimonialListResponse {
  data: AdminTestimonial[];
  meta: PaginationMeta;
}

/** GET /testimonials?courseId — published only, in admin order. */
export const publicTestimonialQuerySchema = z.object({ courseId: idSchema.optional() }).strict();
export type PublicTestimonialQuery = z.infer<typeof publicTestimonialQuerySchema>;

export const publicTestimonialSchema = z.object({
  id: z.string(),
  authorName: z.string(),
  authorTitle: z.string().nullable(),
  quote: z.string(),
  rating: z.number().int().nullable(),
  avatarUrl: z.string().nullable(),
  avatarSrcSet: z.string().nullable(),
  /** Only when the course is publicly listed. */
  course: z.object({ id: z.string(), slug: z.string(), title: z.string() }).nullable(),
});
export type PublicTestimonial = z.infer<typeof publicTestimonialSchema>;

// ─────────────── Public forms ───────────────

/**
 * Honeypot: a field real visitors never see (hidden with CSS, `tabindex=-1`,
 * `autocomplete=off`). Bots that fill it get the normal success answer and nothing is stored.
 */
export const HONEYPOT_FIELD = 'website';
const honeypotSchema = z.string().max(500).optional();

export const CONTACT_MESSAGE_MAX_LENGTH = 5000;

/** POST /contact → 204. Creates a support ticket (category CONTACT). */
export const contactRequestSchema = z
  .object({
    name: personNameSchema,
    email: emailSchema,
    subject: requiredText('Subject', 200).refine((s) => s.length >= 3, 'Subject is too short'),
    message: requiredText('Message', CONTACT_MESSAGE_MAX_LENGTH),
    [HONEYPOT_FIELD]: honeypotSchema,
  })
  .strict();
export type ContactRequest = z.input<typeof contactRequestSchema>;

/** POST /leads → 204 (also for an email already on the list: nothing reveals membership). */
export const leadRequestSchema = z
  .object({
    email: emailSchema,
    name: personNameSchema.optional(),
    [HONEYPOT_FIELD]: honeypotSchema,
  })
  .strict();
export type LeadRequest = z.input<typeof leadRequestSchema>;
