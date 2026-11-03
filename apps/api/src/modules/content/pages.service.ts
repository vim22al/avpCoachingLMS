import {
  pageSlugSchema,
  type upsertPageRequestSchema,
  type AdminPage,
  type AdminPageListItem,
  type PublicPage,
} from '@avp/shared';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { sanitizeRichText } from '../../utils/sanitize-html.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { AppError } from '../../utils/app-error.js';
import { isUniqueViolation, notFound } from '../courses/course-helpers.js';

// CMS pages (docs/API.md §4 GET /pages/:slug, §8 GET/PUT /admin/pages/:slug): about, privacy,
// terms, refund policy, … Body HTML is sanitized on every write (docs/SECURITY.md §6) and only
// sanitized HTML is ever stored or returned. Unpublished pages are 404 publicly.

const pageSelect = {
  id: true,
  slug: true,
  title: true,
  bodyHtml: true,
  seoTitle: true,
  seoDescription: true,
  isPublished: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.PageContentSelect;

type PageRow = Prisma.PageContentGetPayload<{ select: typeof pageSelect }>;

/** A slug from the URL; anything that is not a valid slug behaves like an unknown page. */
function parseSlug(slug: string | undefined): string {
  const parsed = pageSlugSchema.safeParse(slug);
  if (!parsed.success) throw notFound('Page');
  return parsed.data;
}

export function createPageService({ prisma }: { prisma: PrismaClient }) {
  async function editors(
    ids: (string | null)[],
  ): Promise<Map<string, { id: string; name: string }>> {
    const unique = [...new Set(ids.filter((id): id is string => id !== null))];
    if (unique.length === 0) return new Map();
    const users = await prisma.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true },
    });
    return new Map(users.map((user) => [user.id, user]));
  }

  function toAdminPage(row: PageRow, people: Map<string, { id: string; name: string }>): AdminPage {
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      bodyHtml: row.bodyHtml ?? '',
      seoTitle: row.seoTitle,
      seoDescription: row.seoDescription,
      isPublished: row.isPublished,
      updatedBy: row.updatedById ? (people.get(row.updatedById) ?? null) : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async function adminGet(slug: string): Promise<AdminPage> {
    const row = await prisma.pageContent.findUnique({ where: { slug }, select: pageSelect });
    if (!row) throw notFound('Page');
    return toAdminPage(row, await editors([row.updatedById]));
  }

  return {
    parseSlug,

    /** GET /pages/:slug */
    async getPublic(rawSlug: string | undefined): Promise<PublicPage> {
      const slug = parseSlug(rawSlug);
      const row = await prisma.pageContent.findFirst({
        where: { slug, isPublished: true },
        select: pageSelect,
      });
      if (!row) throw notFound('Page');
      return {
        slug: row.slug,
        title: row.title,
        bodyHtml: row.bodyHtml ?? '',
        seoTitle: row.seoTitle,
        seoDescription: row.seoDescription,
        updatedAt: row.updatedAt.toISOString(),
      };
    },

    /** GET /admin/pages — every page (published or not), by slug. A handful of rows. */
    async adminList(): Promise<AdminPageListItem[]> {
      const rows = await prisma.pageContent.findMany({
        orderBy: { slug: 'asc' },
        select: pageSelect,
      });
      const people = await editors(rows.map((row) => row.updatedById));
      return rows.map((row) => {
        const { bodyHtml: _body, ...item } = toAdminPage(row, people);
        return item;
      });
    },

    /** GET /admin/pages/:slug */
    adminGet: (rawSlug: string | undefined) => adminGet(parseSlug(rawSlug)),

    /** POST /admin/pages — creates a new page; 409 CONFLICT when the slug is taken. */
    async create(
      auth: AuthContext,
      slug: string,
      input: z.output<typeof upsertPageRequestSchema>,
      meta: RequestMeta,
    ): Promise<AdminPage> {
      const conflict = () =>
        new AppError(409, 'CONFLICT', 'A page with this address already exists.', [
          { path: 'slug', message: 'A page with this address already exists' },
        ]);
      try {
        await runTransaction(prisma, async (tx) => {
          const existing = await tx.pageContent.findUnique({
            where: { slug },
            select: { id: true },
          });
          if (existing) throw conflict();
          const row = await tx.pageContent.create({
            data: {
              slug,
              title: input.title,
              bodyHtml: sanitizeRichText(input.bodyHtml),
              seoTitle: input.seoTitle ?? null,
              seoDescription: input.seoDescription ?? null,
              isPublished: input.isPublished,
              updatedById: auth.user.id,
            },
            select: { id: true },
          });
          await recordAudit(tx, {
            actorUserId: auth.user.id,
            action: 'page.create',
            entityType: 'PageContent',
            entityId: row.id,
            metadata: { slug, isPublished: input.isPublished },
            meta,
          });
        });
      } catch (err) {
        // Two creates of the same slug at once: the unique index decides.
        if (isUniqueViolation(err)) throw conflict();
        throw err;
      }
      return adminGet(slug);
    },

    /** PUT /admin/pages/:slug — creates or replaces the page. */
    async upsert(
      auth: AuthContext,
      slug: string,
      input: z.output<typeof upsertPageRequestSchema>,
      meta: RequestMeta,
    ): Promise<{ page: AdminPage; created: boolean }> {
      const data = {
        title: input.title,
        bodyHtml: sanitizeRichText(input.bodyHtml),
        seoTitle: input.seoTitle ?? null,
        seoDescription: input.seoDescription ?? null,
        isPublished: input.isPublished,
        updatedById: auth.user.id,
      };
      const created = await runTransaction(prisma, async (tx) => {
        const existing = await tx.pageContent.findUnique({
          where: { slug },
          select: { id: true, isPublished: true },
        });
        const row = await tx.pageContent.upsert({
          where: { slug },
          create: { slug, ...data },
          update: data,
          select: { id: true },
        });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: existing ? 'page.update' : 'page.create',
          entityType: 'PageContent',
          entityId: row.id,
          metadata: {
            slug,
            isPublished: input.isPublished,
            ...(existing && existing.isPublished !== input.isPublished
              ? { publishedChanged: true }
              : {}),
          },
          meta,
        });
        return !existing;
      });
      return { page: await adminGet(slug), created };
    },

    /** DELETE /admin/pages/:slug */
    async remove(auth: AuthContext, rawSlug: string | undefined, meta: RequestMeta): Promise<void> {
      const slug = parseSlug(rawSlug);
      await runTransaction(prisma, async (tx) => {
        const row = await tx.pageContent.findUnique({ where: { slug }, select: { id: true } });
        if (!row) throw notFound('Page');
        await tx.pageContent.delete({ where: { id: row.id } });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'page.delete',
          entityType: 'PageContent',
          entityId: row.id,
          metadata: { slug },
          meta,
        });
      });
    },
  };
}

export type PageService = ReturnType<typeof createPageService>;
