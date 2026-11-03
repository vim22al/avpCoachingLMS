import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  publicCategorySchema,
  publicCourseCardSchema,
  publicCourseDetailSchema,
  type PaginationMeta,
  type PublicCategory,
  type PublicCourseCard,
  type PublicCourseDetail,
} from '@avp/shared';
import {
  API,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  signedInAgent,
} from './helpers/auth.js';
import { deleteTestCourses, slugFactory } from './helpers/courses.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

const { app, prisma } = buildTestAppWithDeps();
const emailFor = emailFactory('catalogue');
const slugFor = slugFactory('catalogue');
// Every course title carries this marker, so `?q=` isolates this file's courses in lms_test.
const marker = `mk${randomUUID().slice(0, 8)}`;
const adminEmail = emailFor('admin');
const studentEmails = [emailFor('s1'), emailFor('s2')];
const courseIds: string[] = [];
const categoryIds: string[] = [];
const videoAssetIds: string[] = [];

const DAY = 86_400_000;
const PROVIDER_VIDEO_ID = `pv${randomUUID().replace(/-/g, '')}`;
const RESOURCE_KEY = `resources/${randomUUID()}/${randomUUID()}.pdf`;
/** Every fixture lesson has a body containing this; lesson bodies are for enrolled students. */
const LESSON_BODY_MARKER = `lesson-body-${randomUUID()}`;

/** Keys of internal data that must never appear anywhere in a public response. */
const FORBIDDEN_KEYS = [
  'videoAsset',
  'videoAssetId',
  'video',
  'providerVideoId',
  'provider',
  'requireSignedUrls',
  'storageKey',
  'originalFilename',
  'resources',
  'thumbnailKey',
  'youtubeRiskAcknowledgedAt',
  'isPublished',
  'archivedAt',
  'status',
  'visibility',
  'isFeatured',
  'featuredPosition',
  'createdById',
  'createdAt',
  'updatedAt',
  'courseId',
  'sectionId',
  'position',
];

let catX: PublicCategory;
let catY: PublicCategory;
let catDraftOnly: PublicCategory;
let catEmpty: PublicCategory;
type CourseLabel = 'a' | 'b' | 'c' | 'unlisted' | 'draft' | 'archived';
const courses = {} as Record<CourseLabel, { id: string; slug: string }>;
let lessonIds: Record<'video' | 'text' | 'unpublished' | 'deleted' | 'hiddenSection', string>;
let visibleSectionId: string;

async function category(label: string, position: number): Promise<PublicCategory> {
  const row = await prisma.courseCategory.create({
    data: { name: `Cat ${label}`, slug: slugFor(label), position },
    select: { id: true, name: true, slug: true },
  });
  categoryIds.push(row.id);
  return row;
}

interface CourseFixture {
  label: string;
  status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  visibility?: 'PUBLIC' | 'UNLISTED';
  pricePaise?: number;
  salePricePaise?: number | null;
  publishedDaysAgo?: number;
  categories?: PublicCategory[];
  featuredPosition?: number | null;
}

async function course(fixture: CourseFixture): Promise<{ id: string; slug: string }> {
  const status = fixture.status ?? 'PUBLISHED';
  const row = await prisma.course.create({
    data: {
      slug: slugFor(fixture.label),
      title: `Course ${fixture.label} ${marker}`,
      shortDescription: `About ${fixture.label}`,
      descriptionHtml: '<p>Hello</p>',
      status,
      visibility: fixture.visibility ?? 'PUBLIC',
      pricePaise: fixture.pricePaise ?? 0,
      salePricePaise: fixture.salePricePaise ?? null,
      learningOutcomes: ['Outcome'],
      requirements: [],
      targetAudience: [],
      faqs: [{ question: 'Q?', answer: 'A.' }],
      isFeatured: fixture.featuredPosition !== undefined,
      featuredPosition: fixture.featuredPosition ?? null,
      publishedAt:
        status === 'DRAFT' ? null : new Date(Date.now() - (fixture.publishedDaysAgo ?? 5) * DAY),
      archivedAt: status === 'ARCHIVED' ? new Date() : null,
      categories: {
        create: (fixture.categories ?? []).map((cat) => ({ categoryId: cat.id })),
      },
    },
    select: { id: true, slug: true },
  });
  courseIds.push(row.id);
  return row;
}

async function section(courseId: string, title: string, position: number): Promise<string> {
  const row = await prisma.courseSection.create({ data: { courseId, title, position } });
  return row.id;
}

async function lesson(
  courseId: string,
  sectionId: string,
  data: {
    title: string;
    position: number;
    type?: 'VIDEO' | 'TEXT';
    isPublished?: boolean;
    isPreview?: boolean;
    videoAssetId?: string;
    archived?: boolean;
  },
): Promise<string> {
  const row = await prisma.lesson.create({
    data: {
      courseId,
      sectionId,
      title: data.title,
      position: data.position,
      type: data.type ?? 'VIDEO',
      isPublished: data.isPublished ?? true,
      isPreview: data.isPreview ?? false,
      videoAssetId: data.videoAssetId ?? null,
      youtubeRiskAcknowledgedAt: data.videoAssetId ? new Date() : null,
      archivedAt: data.archived ? new Date() : null,
      descriptionHtml: `<p>${data.title}: ${LESSON_BODY_MARKER}</p>`,
    },
  });
  return row.id;
}

async function videoAsset(createdById: string, durationSeconds: number, providerVideoId: string) {
  const row = await prisma.videoAsset.create({
    data: {
      provider: 'CLOUDFLARE_STREAM',
      providerVideoId,
      title: 'Internal video title',
      status: 'READY',
      durationSeconds,
      thumbnailUrl: 'https://videodelivery.example/thumb.jpg',
      createdById,
    },
  });
  videoAssetIds.push(row.id);
  return row.id;
}

beforeAll(async () => {
  const admin = await createTestUser(prisma, { email: adminEmail, role: 'ADMIN' });
  const students = await Promise.all(
    studentEmails.map((email) => createTestUser(prisma, { email })),
  );

  catX = await category('x', 900);
  catY = await category('y', 901);
  catDraftOnly = await category('draftonly', 902);
  catEmpty = await category('empty', 903);

  courses.a = await course({
    label: 'a',
    pricePaise: 50_000,
    publishedDaysAgo: 3,
    categories: [catX],
    featuredPosition: 1,
  });
  courses.b = await course({
    label: 'b',
    pricePaise: 90_000,
    salePricePaise: 10_000,
    publishedDaysAgo: 1,
    categories: [catY],
  });
  courses.c = await course({
    label: 'c',
    pricePaise: 30_000,
    publishedDaysAgo: 2,
    categories: [catX, catY],
    featuredPosition: 0,
  });
  courses.unlisted = await course({
    label: 'unlisted',
    visibility: 'UNLISTED',
    featuredPosition: 2,
  });
  courses.draft = await course({ label: 'draft', status: 'DRAFT', categories: [catDraftOnly] });
  courses.archived = await course({ label: 'archived', status: 'ARCHIVED', categories: [catX] });

  // Course A: a thumbnail, a video lesson with a resource, a text preview, an unpublished and a
  // soft-deleted lesson, and a section whose only lesson is unpublished.
  await prisma.course.update({
    where: { id: courses.a.id },
    data: { thumbnailKey: `thumbnails/${courses.a.id}/${randomUUID()}` },
  });
  const video = await videoAsset(admin.id, 120, PROVIDER_VIDEO_ID);
  const unpublishedVideo = await videoAsset(admin.id, 999, `${PROVIDER_VIDEO_ID}u`);
  const deletedVideo = await videoAsset(admin.id, 500, `${PROVIDER_VIDEO_ID}d`);
  visibleSectionId = await section(courses.a.id, 'Getting started', 0);
  const hiddenSectionId = await section(courses.a.id, 'Coming soon', 1);
  lessonIds = {
    video: await lesson(courses.a.id, visibleSectionId, {
      title: 'Video lesson',
      position: 0,
      videoAssetId: video,
    }),
    deleted: await lesson(courses.a.id, visibleSectionId, {
      title: 'Deleted lesson',
      position: 1,
      videoAssetId: deletedVideo,
      isPublished: false,
      archived: true,
    }),
    unpublished: await lesson(courses.a.id, visibleSectionId, {
      title: 'Unpublished lesson',
      position: 2,
      videoAssetId: unpublishedVideo,
      isPublished: false,
    }),
    text: await lesson(courses.a.id, visibleSectionId, {
      title: 'Text lesson',
      position: 3,
      type: 'TEXT',
      isPreview: true,
    }),
    hiddenSection: await lesson(courses.a.id, hiddenSectionId, {
      title: 'Draft lesson',
      position: 0,
      type: 'TEXT',
      isPublished: false,
    }),
  };
  // A deleted lesson that is still published must not count either (belt and braces).
  await lesson(courses.a.id, visibleSectionId, {
    title: 'Deleted but published',
    position: 4,
    videoAssetId: deletedVideo,
    archived: true,
  });
  await prisma.lessonResource.create({
    data: {
      lessonId: lessonIds.video,
      title: 'Slides',
      kind: 'PDF',
      storageKey: RESOURCE_KEY,
      originalFilename: 'slides.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1234,
    },
  });

  // Popularity: B has two enrollments, A one, C none.
  const enroll = (userId: string, courseId: string) =>
    prisma.enrollment.create({
      data: { userId, courseId, source: 'MANUAL', activeKey: `${userId}:${courseId}` },
    });
  await enroll(students[0]!.id, courses.b.id);
  await enroll(students[1]!.id, courses.b.id);
  await enroll(students[0]!.id, courses.a.id);
});

afterAll(async () => {
  await deleteTestCourses(prisma, courseIds);
  await prisma.videoAsset.deleteMany({ where: { id: { in: videoAssetIds } } });
  await prisma.courseCategory.deleteMany({ where: { id: { in: categoryIds } } });
  await deleteTestUsers(prisma, [adminEmail, ...studentEmails]);
  await disconnectTestPrisma();
});

type ListBody = { data: PublicCourseCard[]; meta: PaginationMeta };

async function list(query: Record<string, string | number> = {}) {
  return request(app)
    .get(`${API}/courses`)
    .query({ q: marker, ...query });
}

async function listBody(query: Record<string, string | number> = {}): Promise<ListBody> {
  return expectStatus(await list(query), 200).body as ListBody;
}

const idsOf = (body: { data: { id: string }[] }) => body.data.map((item) => item.id);

/** Every object key anywhere in a JSON value. */
function collectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      keys.add(key);
      collectKeys(child, keys);
    }
  }
  return keys;
}

describe('GET /courses', () => {
  it('lists only published, listed courses with card fields', async () => {
    const body = await listBody();
    expect(idsOf(body).sort()).toEqual([courses.a.id, courses.b.id, courses.c.id].sort());
    for (const card of body.data) {
      expect(Object.keys(card).sort()).toEqual(Object.keys(publicCourseCardSchema.shape).sort());
      publicCourseCardSchema.strict().parse(card);
    }
  });

  it('counts only published, non-deleted lessons and sums their video durations', async () => {
    const card = (await listBody()).data.find((item) => item.id === courses.a.id)!;
    expect(card.lessonCount).toBe(2);
    expect(card.totalDurationSeconds).toBe(120);
    expect(card.categories).toEqual([catX]);
    expect(card.thumbnailUrl).toMatch(
      new RegExp(`^/api/v1/media/thumbnails/${courses.a.id}/[0-9a-f-]{36}-640\\.webp$`),
    );
    expect(card.thumbnailSrcSet).toContain(' 1280w');
    const cardB = (await listBody()).data.find((item) => item.id === courses.b.id)!;
    expect(cardB).toMatchObject({
      pricePaise: 90_000,
      salePricePaise: 10_000,
      currency: 'INR',
      lessonCount: 0,
      totalDurationSeconds: 0,
      thumbnailUrl: null,
      thumbnailSrcSet: null,
    });
  });

  it('sorts by the allow-listed orders', async () => {
    const order = async (sort: string) => idsOf(await listBody({ sort }));
    const { a, b, c } = courses;
    expect(idsOf(await listBody())).toEqual([b.id, c.id, a.id]);
    expect(await order('newest')).toEqual([b.id, c.id, a.id]);
    // Effective price: B is on sale for ₹100.
    expect(await order('price')).toEqual([b.id, c.id, a.id]);
    expect(await order('-price')).toEqual([a.id, c.id, b.id]);
    expect(await order('popular')).toEqual([b.id, a.id, c.id]);
  });

  it('rejects unknown sorts, unknown parameters and bad paging with 400', async () => {
    const queries: Record<string, string | number>[] = [
      { sort: 'title' },
      { sort: '-newest' },
      { sort: 'publishedAt' },
      { status: 'DRAFT' },
      { visibility: 'UNLISTED' },
      { pageSize: 101 },
      { page: 0 },
      // Past the page cap (huge offsets used to reach MySQL and fail with 500).
      { page: 10_001 },
      { page: '100000000000000' },
      { page: '9007199254740991' },
      { category: 'Not A Slug' },
    ];
    for (const query of queries) {
      const res = expectStatus(await list(query), 400);
      expect((res.body as { error: { code: string } }).error.code).toBe('VALIDATION_ERROR');
      expect(res.headers['cache-control']).toBe('no-store');
    }
  });

  it('paginates with meta', async () => {
    const page1 = await listBody({ pageSize: 2, page: 1 });
    expect(page1.meta).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2 });
    expect(idsOf(page1)).toEqual([courses.b.id, courses.c.id]);
    const page2 = await listBody({ pageSize: 2, page: 2 });
    expect(page2.meta).toEqual({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
    expect(idsOf(page2)).toEqual([courses.a.id]);
    const beyond = await listBody({ pageSize: 2, page: 5 });
    expect(beyond.data).toEqual([]);
    expect(beyond.meta.total).toBe(3);
  });

  it('filters by search text and category slug', async () => {
    expect(idsOf(await listBody({ q: `Course a ${marker}` }))).toEqual([courses.a.id]);
    // Case-insensitive.
    expect(idsOf(await listBody({ q: `COURSE B ${marker}` }))).toEqual([courses.b.id]);
    expect(idsOf(await listBody({ category: catX.slug }))).toEqual([courses.c.id, courses.a.id]);
    expect(idsOf(await listBody({ category: catY.slug }))).toEqual([courses.b.id, courses.c.id]);
    expect((await listBody({ category: catDraftOnly.slug })).meta.total).toBe(0);
    expect((await listBody({ category: 'no-such-category' })).data).toEqual([]);
    // LIKE wildcards are literal: `_` and `%` match only themselves.
    expect((await listBody({ q: `_${marker}` })).meta.total).toBe(0);
    expect((await listBody({ q: `%${marker}` })).meta.total).toBe(0);
  });

  it('is publicly cacheable for anonymous visitors, never for signed-in ones', async () => {
    const res = expectStatus(await list(), 200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(res.headers['set-cookie']).toBeUndefined();

    const student = await signedInAgent(app, studentEmails[0]!);
    const signedIn = expectStatus(await student.get(`${API}/courses`).query({ q: marker }), 200);
    expect(signedIn.headers['cache-control']).toBe('no-store');
    expect(idsOf(signedIn.body as ListBody)).toEqual(idsOf(res.body as ListBody));

    // A dead session cookie is cleared (Set-Cookie), so that response is not cacheable either.
    const stale = expectStatus(
      await request(app).get(`${API}/courses`).query({ q: marker }).set('Cookie', 'sid=bogus'),
      200,
    );
    expect(stale.headers['set-cookie']).toBeDefined();
    expect(stale.headers['cache-control']).toBe('no-store');
  });
});

describe('GET /courses/:slug', () => {
  async function detail(slug: string) {
    return request(app).get(`${API}/courses/${encodeURIComponent(slug)}`);
  }

  it('returns a published course with only published, non-deleted curriculum', async () => {
    const res = expectStatus(await detail(courses.a.slug), 200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    const course = (res.body as { data: PublicCourseDetail }).data;
    publicCourseDetailSchema.strict().parse(course);
    expect(course).toMatchObject({
      id: courses.a.id,
      slug: courses.a.slug,
      lessonCount: 2,
      totalDurationSeconds: 120,
      descriptionHtml: '<p>Hello</p>',
      learningOutcomes: ['Outcome'],
      faqs: [{ question: 'Q?', answer: 'A.' }],
      accessPolicy: 'LIFETIME',
    });
    // The section holding only an unpublished lesson is left out.
    expect(course.sections).toEqual([
      {
        id: visibleSectionId,
        title: 'Getting started',
        lessons: [
          {
            id: lessonIds.video,
            title: 'Video lesson',
            type: 'VIDEO',
            durationSeconds: 120,
            isPreview: false,
          },
          {
            id: lessonIds.text,
            title: 'Text lesson',
            type: 'TEXT',
            durationSeconds: null,
            isPreview: true,
          },
        ],
      },
    ]);
  });

  it('reaches UNLISTED courses by slug', async () => {
    const res = expectStatus(await detail(courses.unlisted.slug), 200);
    expect((res.body as { data: PublicCourseDetail }).data.id).toBe(courses.unlisted.id);
  });

  it('returns 404 for DRAFT, ARCHIVED, unknown and malformed slugs', async () => {
    for (const slug of [
      courses.draft.slug,
      courses.archived.slug,
      slugFor('missing'),
      'Bad Slug!',
      courses.a.id,
    ]) {
      const res = expectStatus(await detail(slug), 404);
      expect((res.body as { error: { code: string } }).error.code).toBe('NOT_FOUND');
      expect(res.headers['cache-control']).toBe('no-store');
    }
  });
});

describe('GET /categories', () => {
  it('lists categories with at least one listed course, in admin order', async () => {
    const res = expectStatus(await request(app).get(`${API}/categories`), 200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    const categories = (res.body as { data: PublicCategory[] }).data;
    for (const item of categories) publicCategorySchema.strict().parse(item);
    const ours = categories.filter((item) => categoryIds.includes(item.id));
    // catDraftOnly (draft course only) and catEmpty are hidden.
    expect(ours).toEqual([catX, catY]);
    expect(ours).not.toContainEqual(catDraftOnly);
    expect(ours).not.toContainEqual(catEmpty);
  });
});

describe('GET /site', () => {
  it('returns featured, listed course ids in display order', async () => {
    const res = expectStatus(await request(app).get(`${API}/site`), 200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    const site = (res.body as { data: { featuredCourseIds: string[] } }).data;
    // Website content sections plus the featured ids (content is tested in content.test.ts).
    expect(Object.keys(site)).toContain('featuredCourseIds');
    // The unlisted course is featured too, but never shown on the home page.
    expect(site.featuredCourseIds.filter((id) => courseIds.includes(id))).toEqual([
      courses.c.id,
      courses.a.id,
    ]);
  });
});

describe('public responses never expose internal data (deep key scan)', () => {
  it('has no internal keys or values in list, detail, categories or site', async () => {
    const bodies = [
      (await listBody()) as unknown,
      (await listBody({ sort: 'popular' })) as unknown,
      expectStatus(await request(app).get(`${API}/courses/${courses.a.slug}`), 200).body,
      expectStatus(await request(app).get(`${API}/courses/${courses.unlisted.slug}`), 200).body,
      expectStatus(await request(app).get(`${API}/categories`), 200).body,
      expectStatus(await request(app).get(`${API}/site`), 200).body,
    ];
    const thumbnailKey = (
      await prisma.course.findUniqueOrThrow({
        where: { id: courses.a.id },
        select: { thumbnailKey: true },
      })
    ).thumbnailKey!;
    for (const body of bodies) {
      const keys = collectKeys(body);
      for (const key of FORBIDDEN_KEYS) expect(keys.has(key), `key "${key}"`).toBe(false);
      const json = JSON.stringify(body);
      expect(json).not.toContain(PROVIDER_VIDEO_ID);
      expect(json).not.toContain(LESSON_BODY_MARKER);
      expect(json).not.toContain(RESOURCE_KEY);
      expect(json).not.toContain('slides.pdf');
      expect(json).not.toContain('Internal video title');
      expect(json).not.toContain('videodelivery.example');
      expect(json).not.toContain('Deleted lesson');
      expect(json).not.toContain('Unpublished lesson');
      expect(json).not.toContain(lessonIds.deleted);
      expect(json).not.toContain(lessonIds.unpublished);
      expect(json).not.toContain(lessonIds.hiddenSection);
      expect(json).not.toContain(courses.draft.id);
      expect(json).not.toContain(courses.archived.id);
      // Only the derived variant URLs travel, never the stored base key on its own.
      expect(json.replaceAll(/-(320|640|1280)\.webp/g, '')).not.toMatch(
        new RegExp(`"${thumbnailKey}"`),
      );
    }
  });
});
