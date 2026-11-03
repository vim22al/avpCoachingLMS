import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminCategory, AdminCourseDetail, AdminLesson, AdminSection } from '@avp/shared';
import {
  API,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  fetchCsrfToken,
  signedInAgent,
  type Agent,
} from './helpers/auth.js';
import { call, deleteTestCourses, slugFactory } from './helpers/courses.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

const { app, prisma } = buildTestAppWithDeps();
const emailFor = emailFactory('courses');
const slugFor = slugFactory('courses');
const adminEmail = emailFor('admin');
const studentEmail = emailFor('student');
const courseIds: string[] = [];
const categoryIds: string[] = [];
let admin: Agent;

async function createCourse(body: object = {}): Promise<AdminCourseDetail> {
  const res = expectStatus(
    await call(admin, 'post', '/admin/courses', { title: 'Test course', ...body }),
    201,
  );
  const course = (res.body as { data: AdminCourseDetail }).data;
  courseIds.push(course.id);
  return course;
}

const ids = (body: unknown) => (body as { data: { id: string }[] }).data.map((item) => item.id);

async function patchCourse(id: string, body: object) {
  return call(admin, 'patch', `/admin/courses/${id}`, body);
}

async function createCategory(label: string): Promise<AdminCategory> {
  const res = expectStatus(
    await call(admin, 'post', '/admin/categories', { name: `Cat ${label}`, slug: slugFor(label) }),
    201,
  );
  const category = (res.body as { data: AdminCategory }).data;
  categoryIds.push(category.id);
  return category;
}

/** A course with one section and one published text lesson, ready to publish. */
async function publishableCourse(body: object = {}): Promise<AdminCourseDetail> {
  const course = await createCourse({ shortDescription: 'Learn things', ...body });
  const section = (
    expectStatus(
      await call(admin, 'post', `/admin/courses/${course.id}/sections`, { title: 'Intro' }),
      201,
    ).body as { data: AdminSection }
  ).data;
  const lesson = (
    expectStatus(
      await call(admin, 'post', `/admin/sections/${section.id}/lessons`, {
        title: 'Welcome',
        type: 'TEXT',
      }),
      201,
    ).body as { data: AdminLesson }
  ).data;
  expectStatus(
    await call(admin, 'patch', `/admin/lessons/${lesson.id}`, { isPublished: true }),
    200,
  );
  return course;
}

beforeAll(async () => {
  await createTestUser(prisma, { email: adminEmail, role: 'ADMIN' });
  await createTestUser(prisma, { email: studentEmail });
  admin = await signedInAgent(app, adminEmail);
});

afterAll(async () => {
  await deleteTestCourses(prisma, courseIds);
  await prisma.courseCategoryAssignment.deleteMany({ where: { categoryId: { in: categoryIds } } });
  await prisma.courseCategory.deleteMany({ where: { id: { in: categoryIds } } });
  await deleteTestUsers(prisma, [adminEmail, studentEmail]);
  await disconnectTestPrisma();
});

describe('POST /admin/courses', () => {
  it('creates a DRAFT with defaults and a slug from the title', async () => {
    const title = `Intro to C++ & Go ${slugFor('t')}`;
    const course = await createCourse({ title });
    expect(course).toMatchObject({
      title,
      status: 'DRAFT',
      visibility: 'PUBLIC',
      pricePaise: 0,
      salePricePaise: null,
      currency: 'INR',
      accessPolicy: 'LIFETIME',
      shortDescription: '',
      learningOutcomes: [],
      faqs: [],
      thumbnailUrl: null,
      sections: [],
      lessonCount: 0,
    });
    expect(course.slug).toMatch(/^intro-to-c-go-courses-t-/);
    expect(course.publishIssues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(['shortDescription', 'lessons']),
    );

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'course.create', entityId: course.id },
    });
    expect(audit).not.toBeNull();
  });

  it('suffixes a generated slug that is taken, and rejects an explicit duplicate', async () => {
    const title = `Same title ${slugFor('dup')}`;
    const first = await createCourse({ title });
    const second = await createCourse({ title });
    expect(second.slug).toBe(`${first.slug}-2`);

    const res = await call(admin, 'post', '/admin/courses', { title: 'x', slug: first.slug });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'CONFLICT', details: [{ path: 'slug' }] });
  });

  it('validates the body strictly', async () => {
    for (const body of [
      {},
      { title: '' },
      { title: 'ok', status: 'PUBLISHED' },
      { title: 'ok', slug: 'Bad Slug' },
      { title: 'ok', pricePaise: 10.5 },
      { title: 'ok', pricePaise: -1 },
      { title: 'ok', pricePaise: 1000, salePricePaise: 1000 },
    ]) {
      const res = await call(admin, 'post', '/admin/courses', body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('requires CSRF', async () => {
    const res = await admin.post(`${API}/admin/courses`).send({ title: 'No token' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });
});

describe('PATCH /admin/courses/:courseId', () => {
  it('updates every PRD field', async () => {
    const course = await createCourse();
    const category = await createCategory('upd');
    const endsAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const res = expectStatus(
      await patchCourse(course.id, {
        title: 'Updated',
        slug: slugFor('updated'),
        subtitle: 'Sub',
        shortDescription: 'Short',
        descriptionHtml: '<p>Long</p>',
        visibility: 'UNLISTED',
        pricePaise: 499_900,
        salePricePaise: 299_900,
        accessPolicy: 'FIXED_DATE',
        accessEndsAt: endsAt,
        allowRepurchase: false,
        learningOutcomes: ['One', 'Two'],
        requirements: ['A laptop'],
        targetAudience: ['Beginners'],
        faqs: [{ question: 'Q?', answer: 'A.' }],
        seoTitle: 'SEO',
        seoDescription: 'SEO description',
        categoryIds: [category.id],
      }),
      200,
    );
    expect(res.body.data).toMatchObject({
      title: 'Updated',
      slug: slugFor('updated'),
      subtitle: 'Sub',
      shortDescription: 'Short',
      descriptionHtml: '<p>Long</p>',
      visibility: 'UNLISTED',
      pricePaise: 499_900,
      salePricePaise: 299_900,
      accessPolicy: 'FIXED_DATE',
      accessDays: null,
      accessEndsAt: endsAt,
      allowRepurchase: false,
      learningOutcomes: ['One', 'Two'],
      requirements: ['A laptop'],
      targetAudience: ['Beginners'],
      faqs: [{ question: 'Q?', answer: 'A.' }],
      seoTitle: 'SEO',
      seoDescription: 'SEO description',
      categories: [{ id: category.id, name: category.name, slug: category.slug }],
    });

    // Clearing: empty strings → null, switching policy clears the old policy's value.
    const cleared = expectStatus(
      await patchCourse(course.id, {
        subtitle: '',
        seoTitle: null,
        salePricePaise: null,
        accessPolicy: 'LIFETIME',
        categoryIds: [],
      }),
      200,
    ).body.data as AdminCourseDetail;
    expect(cleared).toMatchObject({
      subtitle: null,
      seoTitle: null,
      salePricePaise: null,
      accessPolicy: 'LIFETIME',
      accessEndsAt: null,
      categories: [],
    });
  });

  it('checks sale price against the stored price and access policy values', async () => {
    const course = await createCourse({ pricePaise: 10_000 });
    let res = await patchCourse(course.id, { salePricePaise: 10_000 });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([
      { path: 'salePricePaise', message: 'Sale price must be lower than the price' },
    ]);
    expectStatus(await patchCourse(course.id, { salePricePaise: 5_000 }), 200);
    // Lowering the price below the existing sale price is rejected too.
    res = await patchCourse(course.id, { pricePaise: 4_000 });
    expect(res.status).toBe(400);
    // A free course cannot keep a sale price.
    res = await patchCourse(course.id, { pricePaise: 0 });
    expect(res.status).toBe(400);

    res = await patchCourse(course.id, { accessPolicy: 'DAYS_AFTER_ENROLLMENT' });
    expect(res.body.error.details[0].path).toBe('accessDays');
    res = expectStatus(
      await patchCourse(course.id, { accessPolicy: 'DAYS_AFTER_ENROLLMENT', accessDays: 365 }),
      200,
    );
    expect(res.body.data).toMatchObject({ accessDays: 365, accessEndsAt: null });
    res = await patchCourse(course.id, { accessPolicy: 'FIXED_DATE' });
    expect(res.body.error.details[0].path).toBe('accessEndsAt');
  });

  it('sanitizes rich text on write', async () => {
    const course = await createCourse();
    const res = expectStatus(
      await patchCourse(course.id, {
        descriptionHtml:
          '<p onclick="steal()">Hello<script>alert(1)</script></p>' +
          '<img src="x" onerror="alert(1)"><a href="javascript:alert(1)">link</a>',
      }),
      200,
    );
    const html = (res.body.data as AdminCourseDetail).descriptionHtml;
    expect(html).not.toMatch(/script|onerror|onclick|javascript:|alert/i);
    expect(html).toBe('<p>Hello</p><a rel="noopener noreferrer nofollow">link</a>');
  });

  it('rejects unknown categories, a taken slug and unknown courses', async () => {
    const course = await createCourse();
    const other = await createCourse();
    let res = await patchCourse(course.id, {
      categoryIds: ['0190a0b0-0000-7000-8000-000000000000'],
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('categoryIds');
    res = await patchCourse(course.id, { slug: other.slug });
    expect(res.status).toBe(409);
    res = await patchCourse('0190a0b0-0000-7000-8000-000000000000', { title: 'x' });
    expect(res.status).toBe(404);
    res = await call(admin, 'get', '/admin/courses/not-a-uuid');
    expect(res.status).toBe(404);
    res = await patchCourse(course.id, {});
    expect(res.status).toBe(400);
  });
});

describe('status transitions', () => {
  it('refuses to publish with every unmet rule listed (409)', async () => {
    const course = await createCourse({
      pricePaise: 1000,
      accessPolicy: 'FIXED_DATE',
      accessEndsAt: new Date(Date.now() - 86_400_000).toISOString(),
    });
    const res = await call(admin, 'post', `/admin/courses/${course.id}/publish`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PUBLISH_REQUIREMENTS_NOT_MET');
    const paths = (res.body.error.details as { path: string }[]).map((d) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['shortDescription', 'lessons', 'accessEndsAt']));
    const stored = await prisma.course.findUniqueOrThrow({ where: { id: course.id } });
    expect(stored.status).toBe('DRAFT');
  });

  it('does not count unpublished lessons', async () => {
    const course = await createCourse({ shortDescription: 'x' });
    const section = (
      await call(admin, 'post', `/admin/courses/${course.id}/sections`, { title: 'S' })
    ).body.data as AdminSection;
    await call(admin, 'post', `/admin/sections/${section.id}/lessons`, {
      title: 'Draft lesson',
      type: 'TEXT',
    });
    const res = await call(admin, 'post', `/admin/courses/${course.id}/publish`);
    expect(res.status).toBe(409);
    expect(res.body.error.details).toEqual([
      { path: 'lessons', message: 'Publish at least one lesson' },
    ]);
  });

  it('publishes, unpublishes, archives and republishes', async () => {
    const course = await publishableCourse();
    let res = expectStatus(await call(admin, 'post', `/admin/courses/${course.id}/publish`), 200);
    const published = res.body.data as AdminCourseDetail;
    expect(published).toMatchObject({ status: 'PUBLISHED', lessonCount: 1, publishIssues: [] });
    expect(published.publishedAt).not.toBeNull();

    res = await call(admin, 'post', `/admin/courses/${course.id}/publish`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ILLEGAL_STATE');

    // A published course must keep meeting the rules while it is edited.
    res = await patchCourse(course.id, { shortDescription: '' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PUBLISH_REQUIREMENTS_NOT_MET');
    // …and cannot lose its last published lesson.
    const lessonId = published.sections[0]!.lessons[0]!.id;
    res = await call(admin, 'patch', `/admin/lessons/${lessonId}`, { isPublished: false });
    expect(res.status).toBe(409);
    res = await call(admin, 'delete', `/admin/lessons/${lessonId}`);
    expect(res.status).toBe(409);

    res = expectStatus(await call(admin, 'post', `/admin/courses/${course.id}/unpublish`), 200);
    expect(res.body.data.status).toBe('DRAFT');
    res = await call(admin, 'post', `/admin/courses/${course.id}/unpublish`);
    expect(res.status).toBe(409);

    res = expectStatus(await call(admin, 'post', `/admin/courses/${course.id}/archive`), 200);
    expect(res.body.data.status).toBe('ARCHIVED');
    expect(res.body.data.archivedAt).not.toBeNull();
    res = await call(admin, 'post', `/admin/courses/${course.id}/archive`);
    expect(res.status).toBe(409);

    res = expectStatus(await call(admin, 'post', `/admin/courses/${course.id}/publish`), 200);
    expect(res.body.data).toMatchObject({
      status: 'PUBLISHED',
      archivedAt: null,
      publishedAt: published.publishedAt,
    });

    const actions = await prisma.auditLog.findMany({
      where: { entityId: course.id, action: { startsWith: 'course.' } },
      select: { action: true },
    });
    expect(actions.map((a) => a.action)).toEqual(
      expect.arrayContaining(['course.publish', 'course.unpublish', 'course.archive']),
    );
  });

  it('requires the YouTube acknowledgement for paid courses', async () => {
    const course = await publishableCourse({ pricePaise: 50_000 });
    const lessonId = (
      (await call(admin, 'get', `/admin/courses/${course.id}`)).body.data as AdminCourseDetail
    ).sections[0]!.lessons[0]!.id;
    const user = await prisma.user.findUniqueOrThrow({ where: { email: adminEmail } });
    const asset = await prisma.videoAsset.create({
      data: {
        provider: 'YOUTUBE',
        providerVideoId: `yt${slugFor('v').slice(-9)}`,
        title: 'Demo',
        status: 'READY',
        durationSeconds: 120,
        createdById: user.id,
      },
    });
    try {
      expectStatus(
        await call(admin, 'patch', `/admin/lessons/${lessonId}`, {
          type: 'VIDEO',
          videoAssetId: asset.id,
        }),
        200,
      );
      let res = await call(admin, 'post', `/admin/courses/${course.id}/publish`);
      expect(res.status).toBe(409);
      expect(res.body.error.details[0].path).toBe('lessons.youtubeRisk');

      res = expectStatus(
        await call(admin, 'patch', `/admin/lessons/${lessonId}`, { acknowledgeYoutubeRisk: true }),
        200,
      );
      const lesson = res.body.data as AdminLesson;
      expect(lesson.youtubeRiskAcknowledgedAt).not.toBeNull();
      expect(lesson.durationSeconds).toBe(120);
      expect(lesson.video).toEqual({
        id: asset.id,
        title: 'Demo',
        provider: 'YOUTUBE',
        status: 'READY',
        durationSeconds: 120,
      });
      expect(JSON.stringify(res.body)).not.toContain(asset.providerVideoId);

      res = expectStatus(await call(admin, 'post', `/admin/courses/${course.id}/publish`), 200);
      expect(res.body.data.totalDurationSeconds).toBe(120);
    } finally {
      await prisma.lesson.updateMany({
        where: { videoAssetId: asset.id },
        data: { videoAssetId: null },
      });
      await prisma.videoAsset.delete({ where: { id: asset.id } });
    }
  });
});

describe('DELETE /admin/courses/:courseId', () => {
  it('hard-deletes a draft with its curriculum', async () => {
    const course = await publishableCourse();
    expectStatus(await call(admin, 'delete', `/admin/courses/${course.id}`), 204);
    expect(await prisma.course.findUnique({ where: { id: course.id } })).toBeNull();
    expect(await prisma.lesson.count({ where: { courseId: course.id } })).toBe(0);
    expect(
      await prisma.auditLog.count({ where: { action: 'course.delete', entityId: course.id } }),
    ).toBe(1);
    expect((await call(admin, 'get', `/admin/courses/${course.id}`)).status).toBe(404);
  });

  it('refuses non-draft courses', async () => {
    const course = await publishableCourse();
    await call(admin, 'post', `/admin/courses/${course.id}/publish`);
    const res = await call(admin, 'delete', `/admin/courses/${course.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ILLEGAL_STATE');
  });

  it('is blocked by financial history (409 HAS_FINANCIAL_HISTORY)', async () => {
    const course = await createCourse({ pricePaise: 10_000 });
    const student = await prisma.user.findUniqueOrThrow({ where: { email: studentEmail } });
    await prisma.order.create({
      data: {
        orderNumber: `T-${slugFor('o').slice(-20)}`,
        userId: student.id,
        status: 'PAID',
        subtotalPaise: 10_000,
        totalPaise: 10_000,
        items: {
          create: {
            courseId: course.id,
            courseTitleSnapshot: course.title,
            unitPricePaise: 10_000,
            finalPricePaise: 10_000,
          },
        },
      },
    });
    const res = await call(admin, 'delete', `/admin/courses/${course.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('HAS_FINANCIAL_HISTORY');
    expect(await prisma.course.findUnique({ where: { id: course.id } })).not.toBeNull();
    // Archiving remains possible.
    expectStatus(await call(admin, 'post', `/admin/courses/${course.id}/archive`), 200);
  });
});

describe('GET /admin/courses', () => {
  it('lists with search, status filter, sort allow-list and pagination', async () => {
    const tag = slugFor('list');
    const a = await createCourse({ title: `Alpha ${tag}`, pricePaise: 300 });
    const b = await createCourse({ title: `Beta ${tag}`, pricePaise: 100 });
    await prisma.course.update({ where: { id: b.id }, data: { status: 'ARCHIVED' } });

    let res = expectStatus(await call(admin, 'get', `/admin/courses?q=${tag}&sort=price`), 200);
    expect(ids(res.body)).toEqual([b.id, a.id]);
    expect(res.body.meta).toEqual({ page: 1, pageSize: 20, total: 2, totalPages: 1 });
    expect(res.body.data[0]).toMatchObject({ status: 'ARCHIVED', lessonCount: 0, sectionCount: 0 });

    res = expectStatus(await call(admin, 'get', `/admin/courses?q=${tag}&status=DRAFT`), 200);
    expect(ids(res.body)).toEqual([a.id]);

    res = expectStatus(
      await call(admin, 'get', `/admin/courses?q=${tag}&sort=-title&page=2&pageSize=1`),
      200,
    );
    expect(ids(res.body)).toEqual([a.id]);
    expect(res.body.meta).toEqual({ page: 2, pageSize: 1, total: 2, totalPages: 2 });

    for (const query of ['sort=secret', 'pageSize=101', 'status=GONE', 'unknown=1']) {
      res = await call(admin, 'get', `/admin/courses?${query}`);
      expect({ query, status: res.status }).toEqual({ query, status: 400 });
    }
  });
});

describe('/admin/categories', () => {
  it('creates, lists, updates, reorders and deletes categories', async () => {
    const one = await createCategory('one');
    const two = await createCategory('two');
    expect(one).toMatchObject({ courseCount: 0, slug: slugFor('one') });

    let res = await call(admin, 'post', '/admin/categories', { name: 'Dup', slug: one.slug });
    expect(res.status).toBe(409);

    res = expectStatus(
      await call(admin, 'patch', `/admin/categories/${one.id}`, { name: 'Renamed' }),
      200,
    );
    expect(res.body.data.name).toBe('Renamed');

    const all = (
      expectStatus(await call(admin, 'get', '/admin/categories'), 200).body.data as AdminCategory[]
    ).map((c) => c.id);
    const reversed = [...all].reverse();
    res = expectStatus(
      await call(admin, 'put', '/admin/categories/order', { categoryIds: reversed }),
      200,
    );
    expect((res.body.data as AdminCategory[]).map((c) => c.id)).toEqual(reversed);
    expect((res.body.data as AdminCategory[]).map((c) => c.position)).toEqual(
      reversed.map((_, i) => i),
    );
    // Partial lists are rejected.
    res = await call(admin, 'put', '/admin/categories/order', { categoryIds: [one.id] });
    expect(res.status).toBe(400);

    // In use → cannot be deleted.
    const course = await createCourse({ categoryIds: [two.id] });
    expect(course.categories.map((c) => c.id)).toEqual([two.id]);
    res = await call(admin, 'delete', `/admin/categories/${two.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');

    expectStatus(await call(admin, 'delete', `/admin/categories/${one.id}`), 204);
    const after = (await call(admin, 'get', '/admin/categories')).body.data as AdminCategory[];
    expect(after.find((c) => c.id === one.id)).toBeUndefined();
    expect(after.map((c) => c.position)).toEqual(after.map((_, i) => i));
  });

  it('generates a slug from the name', async () => {
    const res = expectStatus(
      await call(admin, 'post', '/admin/categories', { name: `Data Science ${slugFor('g')}` }),
      201,
    );
    categoryIds.push((res.body as { data: AdminCategory }).data.id);
    expect(res.body.data.slug).toMatch(/^data-science-courses-g-/);
  });
});

describe('admin-only access', () => {
  it('rejects students on the course routes', async () => {
    const student = await signedInAgent(app, studentEmail);
    const res = await call(student, 'post', '/admin/courses', { title: 'Nope' });
    expect(res.status).toBe(403);
  });
});

describe('published courses stay publishable while they are edited', () => {
  const assetIds: string[] = [];

  async function youtubeAsset(label: string): Promise<string> {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: adminEmail } });
    const asset = await prisma.videoAsset.create({
      data: {
        provider: 'YOUTUBE',
        providerVideoId: `yt${label}${slugFor('v').slice(-8)}`,
        title: `Demo ${label}`,
        status: 'READY',
        durationSeconds: 60,
        createdById: user.id,
      },
    });
    assetIds.push(asset.id);
    return asset.id;
  }

  async function publishedCourse(body: object) {
    const course = await publishableCourse(body);
    const published = expectStatus(
      await call(admin, 'post', `/admin/courses/${course.id}/publish`),
      200,
    ).body.data as AdminCourseDetail;
    const section = published.sections[0]!;
    return { course: published, section, lessonId: section.lessons[0]!.id };
  }

  const patchLesson = (lessonId: string, body: object) =>
    call(admin, 'patch', `/admin/lessons/${lessonId}`, body);

  function expectYoutubeRefusal(res: { status: number; body: unknown }) {
    expect(res.status).toBe(409);
    const { error } = res.body as { error: { code: string; details: { path: string }[] } };
    expect(error.code).toBe('PUBLISH_REQUIREMENTS_NOT_MET');
    expect(error.details.map((d) => d.path)).toEqual(['lessons.youtubeRisk']);
  }

  afterAll(async () => {
    await prisma.lesson.updateMany({
      where: { videoAssetId: { in: assetIds } },
      data: { videoAssetId: null },
    });
    await prisma.videoAsset.deleteMany({ where: { id: { in: assetIds } } });
  });

  it('refuses lesson edits that leave a paid course with an unconfirmed YouTube video', async () => {
    const { course, section, lessonId } = await publishedCourse({ pricePaise: 50_000 });
    const first = await youtubeAsset('a');
    const second = await youtubeAsset('b');

    // Attaching a YouTube video to the published lesson needs the warning confirmed.
    expectYoutubeRefusal(await patchLesson(lessonId, { type: 'VIDEO', videoAssetId: first }));
    const unchanged = await prisma.lesson.findUniqueOrThrow({ where: { id: lessonId } });
    expect(unchanged).toMatchObject({ type: 'TEXT', videoAssetId: null });

    // An unpublished lesson may hold one, but publishing it needs the confirmation.
    const draft = (
      expectStatus(
        await call(admin, 'post', `/admin/sections/${section.id}/lessons`, {
          title: 'Video',
          type: 'VIDEO',
        }),
        201,
      ).body.data as AdminLesson
    ).id;
    expectStatus(await patchLesson(draft, { videoAssetId: first }), 200);
    expectYoutubeRefusal(await patchLesson(draft, { isPublished: true }));
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: draft } })).isPublished).toBe(
      false,
    );
    expectStatus(
      await patchLesson(draft, { isPublished: true, acknowledgeYoutubeRisk: true }),
      200,
    );

    // Swapping a confirmed video for another YouTube video clears the confirmation → refused…
    expectYoutubeRefusal(await patchLesson(draft, { videoAssetId: second }));
    const kept = await prisma.lesson.findUniqueOrThrow({ where: { id: draft } });
    expect(kept.videoAssetId).toBe(first);
    expect(kept.youtubeRiskAcknowledgedAt).not.toBeNull();
    // …unless it is confirmed in the same request.
    expectStatus(
      await patchLesson(draft, { videoAssetId: second, acknowledgeYoutubeRisk: true }),
      200,
    );

    const after = expectStatus(await call(admin, 'get', `/admin/courses/${course.id}`), 200).body
      .data as AdminCourseDetail;
    expect(after).toMatchObject({ status: 'PUBLISHED', publishIssues: [] });
  });

  it('allows unconfirmed YouTube videos in a free course, but not making it paid', async () => {
    const { course, lessonId } = await publishedCourse({});
    const asset = await youtubeAsset('c');
    expectStatus(await patchLesson(lessonId, { type: 'VIDEO', videoAssetId: asset }), 200);

    const res = await patchCourse(course.id, { pricePaise: 10_000 });
    expectYoutubeRefusal(res);
    expectStatus(await patchLesson(lessonId, { acknowledgeYoutubeRisk: true }), 200);
    expectStatus(await patchCourse(course.id, { pricePaise: 10_000 }), 200);
  });

  it('still allows unrelated edits once a FIXED_DATE access end date has passed', async () => {
    const { course } = await publishedCourse({
      accessPolicy: 'FIXED_DATE',
      accessEndsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    // The end date passes while the course is live.
    await prisma.course.update({
      where: { id: course.id },
      data: { accessEndsAt: new Date(Date.now() - 60_000) },
    });

    const typo = expectStatus(await patchCourse(course.id, { title: 'Typo fixed' }), 200).body
      .data as AdminCourseDetail;
    expect(typo.title).toBe('Typo fixed');
    expect(typo.publishIssues.map((issue) => issue.path)).toEqual(['accessEndsAt']);

    // Other rules are still enforced, and a new end date must be in the future.
    let res = await patchCourse(course.id, { shortDescription: '' });
    expect(res.status).toBe(409);
    expect(res.body.error.details).toEqual([expect.objectContaining({ path: 'shortDescription' })]);
    res = await patchCourse(course.id, {
      accessEndsAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
    expect(res.status).toBe(409);
    expect(res.body.error.details[0].path).toBe('accessEndsAt');

    const fixed = expectStatus(
      await patchCourse(course.id, {
        accessEndsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      }),
      200,
    ).body.data as AdminCourseDetail;
    expect(fixed.publishIssues).toEqual([]);
  });
});

describe('financial history without orders', () => {
  it('blocks deleting a course that only has an enrollment (409 HAS_FINANCIAL_HISTORY)', async () => {
    const course = await createCourse();
    const student = await prisma.user.findUniqueOrThrow({ where: { email: studentEmail } });
    await prisma.enrollment.create({
      data: { userId: student.id, courseId: course.id, source: 'MANUAL' },
    });
    const res = await call(admin, 'delete', `/admin/courses/${course.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('HAS_FINANCIAL_HISTORY');
    expect(await prisma.course.findUnique({ where: { id: course.id } })).not.toBeNull();
  });
});

describe('concurrent category creates', () => {
  it('gives every new category its own position', async () => {
    // At least one existing row to lock (an empty table may tie; ordering then uses the name).
    await createCategory('par-first');
    const token = await fetchCsrfToken(admin);
    const responses = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        admin
          .post(`${API}/admin/categories`)
          .set('X-CSRF-Token', token)
          .send({ name: `Parallel ${i}`, slug: slugFor(`par${i}`) }),
      ),
    );
    expect(responses.map((res) => res.status)).toEqual(Array(6).fill(201));
    categoryIds.push(...responses.map((res) => (res.body as { data: AdminCategory }).data.id));

    const all = expectStatus(await call(admin, 'get', '/admin/categories'), 200).body
      .data as AdminCategory[];
    expect(all.map((c) => c.position)).toEqual(all.map((_, i) => i));
  });
});
