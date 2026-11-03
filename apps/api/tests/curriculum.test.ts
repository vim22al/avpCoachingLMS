import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminCourseDetail, AdminLesson, AdminSection } from '@avp/shared';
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
import { call, deleteTestCourses } from './helpers/courses.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

const { app, prisma } = buildTestAppWithDeps();
const emailFor = emailFactory('curriculum');
const adminEmail = emailFor('admin');
const studentEmail = emailFor('student');
const courseIds: string[] = [];
let admin: Agent;

async function newCourse(): Promise<string> {
  const res = expectStatus(
    await call(admin, 'post', '/admin/courses', { title: 'Curriculum' }),
    201,
  );
  const id = (res.body as { data: AdminCourseDetail }).data.id;
  courseIds.push(id);
  return id;
}

async function addSection(courseId: string, title: string): Promise<AdminSection> {
  const res = await call(admin, 'post', `/admin/courses/${courseId}/sections`, { title });
  return (expectStatus(res, 201).body as { data: AdminSection }).data;
}

async function addLesson(
  sectionId: string,
  title: string,
  body: object = {},
): Promise<AdminLesson> {
  const res = await call(admin, 'post', `/admin/sections/${sectionId}/lessons`, {
    title,
    type: 'TEXT',
    ...body,
  });
  return (expectStatus(res, 201).body as { data: AdminLesson }).data;
}

async function curriculum(courseId: string): Promise<AdminSection[]> {
  const res = await call(admin, 'get', `/admin/courses/${courseId}/sections`);
  return (expectStatus(res, 200).body as { data: AdminSection[] }).data;
}

/** Positions straight from the database (all rows of the course, soft-deleted lessons excluded). */
async function dbPositions(courseId: string) {
  const sections = await prisma.courseSection.findMany({
    where: { courseId },
    orderBy: { position: 'asc' },
    select: {
      id: true,
      position: true,
      lessons: {
        where: { archivedAt: null },
        orderBy: { position: 'asc' },
        select: { id: true, position: true, courseId: true },
      },
    },
  });
  return sections;
}

function expectContiguous(positions: number[]): void {
  expect(positions).toEqual(positions.map((_, i) => i));
}

beforeAll(async () => {
  await createTestUser(prisma, { email: adminEmail, role: 'ADMIN' });
  await createTestUser(prisma, { email: studentEmail });
  admin = await signedInAgent(app, adminEmail);
});

afterAll(async () => {
  await deleteTestCourses(prisma, courseIds);
  await deleteTestUsers(prisma, [adminEmail, studentEmail]);
  await disconnectTestPrisma();
});

describe('sections', () => {
  it('creates, renames, reorders and deletes sections with contiguous positions', async () => {
    const courseId = await newCourse();
    const a = await addSection(courseId, 'A');
    const b = await addSection(courseId, 'B');
    const c = await addSection(courseId, 'C');
    expect([a.position, b.position, c.position]).toEqual([0, 1, 2]);

    const renamed = expectStatus(
      await call(admin, 'patch', `/admin/sections/${b.id}`, { title: 'Bee' }),
      200,
    ).body.data as AdminSection;
    expect(renamed.title).toBe('Bee');

    const res = expectStatus(
      await call(admin, 'put', `/admin/courses/${courseId}/sections/order`, {
        sectionIds: [c.id, a.id, b.id],
      }),
      200,
    );
    expect((res.body.data as AdminSection[]).map((s) => [s.id, s.position])).toEqual([
      [c.id, 0],
      [a.id, 1],
      [b.id, 2],
    ]);

    expectStatus(await call(admin, 'delete', `/admin/sections/${a.id}`), 204);
    const after = await dbPositions(courseId);
    expect(after.map((s) => s.id)).toEqual([c.id, b.id]);
    expectContiguous(after.map((s) => s.position));
  });

  it('rejects reorder lists with foreign, missing or duplicate ids', async () => {
    const courseId = await newCourse();
    const otherCourseId = await newCourse();
    const a = await addSection(courseId, 'A');
    const b = await addSection(courseId, 'B');
    const foreign = await addSection(otherCourseId, 'Foreign');

    for (const sectionIds of [
      [a.id, foreign.id],
      [a.id, b.id, foreign.id],
      [a.id],
      [a.id, a.id],
      [b.id, a.id, '0190a0b0-0000-7000-8000-000000000000'],
    ]) {
      const res = await call(admin, 'put', `/admin/courses/${courseId}/sections/order`, {
        sectionIds,
      });
      expect({ sectionIds, status: res.status }).toEqual({ sectionIds, status: 400 });
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    // Nothing changed.
    expect((await dbPositions(courseId)).map((s) => [s.id, s.position])).toEqual([
      [a.id, 0],
      [b.id, 1],
    ]);
    expect((await dbPositions(otherCourseId)).map((s) => s.position)).toEqual([0]);
  });

  it('refuses to delete a section with lessons (SECTION_NOT_EMPTY)', async () => {
    const courseId = await newCourse();
    const section = await addSection(courseId, 'Full');
    await addLesson(section.id, 'L');
    const res = await call(admin, 'delete', `/admin/sections/${section.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SECTION_NOT_EMPTY');
  });

  it('returns 404 for unknown courses and sections', async () => {
    const unknown = '0190a0b0-0000-7000-8000-000000000000';
    expect(
      (await call(admin, 'post', `/admin/courses/${unknown}/sections`, { title: 'x' })).status,
    ).toBe(404);
    expect((await call(admin, 'patch', `/admin/sections/${unknown}`, { title: 'x' })).status).toBe(
      404,
    );
    expect((await call(admin, 'delete', `/admin/sections/${unknown}`)).status).toBe(404);
    expect(
      (
        await call(admin, 'post', `/admin/sections/${unknown}/lessons`, {
          title: 'x',
          type: 'TEXT',
        })
      ).status,
    ).toBe(404);
  });
});

describe('lessons', () => {
  it('creates and updates lessons with sanitized descriptions', async () => {
    const courseId = await newCourse();
    const section = await addSection(courseId, 'S');
    const lesson = await addLesson(section.id, 'First', {
      type: 'VIDEO',
      isPreview: true,
      descriptionHtml: '<p>Hi<script>x()</script></p><img src=x onerror=alert(1)>',
    });
    expect(lesson).toMatchObject({
      courseId,
      sectionId: section.id,
      type: 'VIDEO',
      position: 0,
      isPreview: true,
      isPublished: false,
      descriptionHtml: '<p>Hi</p>',
      durationSeconds: null,
      video: null,
    });

    const updated = expectStatus(
      await call(admin, 'patch', `/admin/lessons/${lesson.id}`, {
        title: 'Renamed',
        type: 'TEXT',
        isPreview: false,
        isPublished: true,
        descriptionHtml: null,
      }),
      200,
    ).body.data as AdminLesson;
    expect(updated).toMatchObject({
      title: 'Renamed',
      type: 'TEXT',
      isPreview: false,
      isPublished: true,
      descriptionHtml: null,
    });

    let res = await call(admin, 'patch', `/admin/lessons/${lesson.id}`, {
      videoAssetId: '0190a0b0-0000-7000-8000-000000000000',
    });
    expect(res.status).toBe(400);
    res = await call(admin, 'patch', `/admin/lessons/${lesson.id}`, { type: 'QUIZ' });
    expect(res.status).toBe(400);
    res = await call(admin, 'patch', `/admin/lessons/${lesson.id}`, { courseId: 'x' });
    expect(res.status).toBe(400);
    res = await call(admin, 'patch', `/admin/lessons/${lesson.id}`, {
      acknowledgeYoutubeRisk: true,
    });
    expect(res.status).toBe(400);
  });

  it('reorders lessons within a section and rejects foreign ids', async () => {
    const courseId = await newCourse();
    const s1 = await addSection(courseId, 'S1');
    const s2 = await addSection(courseId, 'S2');
    const l1 = await addLesson(s1.id, 'L1');
    const l2 = await addLesson(s1.id, 'L2');
    const l3 = await addLesson(s1.id, 'L3');
    const other = await addLesson(s2.id, 'Other');

    const res = expectStatus(
      await call(admin, 'put', `/admin/sections/${s1.id}/lessons/order`, {
        lessonIds: [l3.id, l1.id, l2.id],
      }),
      200,
    );
    const sections = res.body.data as AdminSection[];
    expect(sections[0]!.lessons.map((l) => [l.id, l.position])).toEqual([
      [l3.id, 0],
      [l1.id, 1],
      [l2.id, 2],
    ]);

    for (const lessonIds of [
      [l3.id, l1.id, l2.id, other.id],
      [l3.id, l1.id, other.id],
      [l1.id, l2.id],
      [l1.id, l1.id, l2.id],
    ]) {
      const bad = await call(admin, 'put', `/admin/sections/${s1.id}/lessons/order`, { lessonIds });
      expect({ lessonIds, status: bad.status }).toEqual({ lessonIds, status: 400 });
    }
    const db = await dbPositions(courseId);
    expect(db[0]!.lessons.map((l) => l.id)).toEqual([l3.id, l1.id, l2.id]);
    expectContiguous(db[0]!.lessons.map((l) => l.position));
    expect(db[1]!.lessons.map((l) => [l.id, l.position])).toEqual([[other.id, 0]]);
  });

  it('moves lessons between sections of the same course, keeping both sequences contiguous', async () => {
    const courseId = await newCourse();
    const s1 = await addSection(courseId, 'S1');
    const s2 = await addSection(courseId, 'S2');
    const a = await addLesson(s1.id, 'A');
    const b = await addLesson(s1.id, 'B');
    const c = await addLesson(s1.id, 'C');
    const x = await addLesson(s2.id, 'X');

    let res = expectStatus(
      await call(admin, 'post', `/admin/lessons/${b.id}/move`, {
        targetSectionId: s2.id,
        position: 0,
      }),
      200,
    );
    let sections = res.body.data as AdminSection[];
    expect(sections[0]!.lessons.map((l) => [l.id, l.position])).toEqual([
      [a.id, 0],
      [c.id, 1],
    ]);
    expect(sections[1]!.lessons.map((l) => [l.id, l.position])).toEqual([
      [b.id, 0],
      [x.id, 1],
    ]);
    const moved = await prisma.lesson.findUniqueOrThrow({ where: { id: b.id } });
    expect(moved).toMatchObject({ sectionId: s2.id, courseId });

    // Past the end appends; same-section moves reorder.
    res = expectStatus(
      await call(admin, 'post', `/admin/lessons/${a.id}/move`, {
        targetSectionId: s1.id,
        position: 99,
      }),
      200,
    );
    sections = res.body.data as AdminSection[];
    expect(sections[0]!.lessons.map((l) => [l.id, l.position])).toEqual([
      [c.id, 0],
      [a.id, 1],
    ]);
  });

  it('never moves a lesson into another course', async () => {
    const courseId = await newCourse();
    const otherCourseId = await newCourse();
    const section = await addSection(courseId, 'Mine');
    const foreign = await addSection(otherCourseId, 'Theirs');
    const lesson = await addLesson(section.id, 'Stay');

    let res = await call(admin, 'post', `/admin/lessons/${lesson.id}/move`, {
      targetSectionId: foreign.id,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('targetSectionId');

    res = await call(admin, 'post', `/admin/lessons/${lesson.id}/move`, {
      targetSectionId: '0190a0b0-0000-7000-8000-000000000000',
    });
    expect(res.status).toBe(404);

    // Reordering a foreign section with this lesson is rejected too.
    res = await call(admin, 'put', `/admin/sections/${foreign.id}/lessons/order`, {
      lessonIds: [lesson.id],
    });
    expect(res.status).toBe(400);

    const stored = await prisma.lesson.findUniqueOrThrow({ where: { id: lesson.id } });
    expect(stored).toMatchObject({ courseId, sectionId: section.id, position: 0 });
    expect(await prisma.lesson.count({ where: { courseId: otherCourseId } })).toBe(0);
  });

  it('hard-deletes lessons without progress and soft-deletes lessons with progress', async () => {
    const courseId = await newCourse();
    const section = await addSection(courseId, 'S');
    const a = await addLesson(section.id, 'A');
    const b = await addLesson(section.id, 'B');
    const c = await addLesson(section.id, 'C');

    expectStatus(await call(admin, 'delete', `/admin/lessons/${a.id}`), 204);
    expect(await prisma.lesson.findUnique({ where: { id: a.id } })).toBeNull();

    const student = await prisma.user.findUniqueOrThrow({ where: { email: studentEmail } });
    await prisma.lessonProgress.create({
      data: { userId: student.id, lessonId: b.id, positionSeconds: 10 },
    });
    expectStatus(await call(admin, 'delete', `/admin/lessons/${b.id}`), 204);
    const archived = await prisma.lesson.findUniqueOrThrow({ where: { id: b.id } });
    expect(archived.archivedAt).not.toBeNull();
    expect(archived.isPublished).toBe(false);
    expect(await prisma.lessonProgress.count({ where: { lessonId: b.id } })).toBe(1);

    // Soft-deleted lessons disappear from the builder and from further edits.
    const sections = await curriculum(courseId);
    expect(sections[0]!.lessons.map((l) => [l.id, l.position])).toEqual([[c.id, 0]]);
    expect((await call(admin, 'get', `/admin/lessons/${b.id}`)).status).toBe(404);
    expect((await call(admin, 'patch', `/admin/lessons/${b.id}`, { title: 'x' })).status).toBe(404);

    // The section still holds the archived lesson, so it cannot be deleted.
    expectStatus(await call(admin, 'delete', `/admin/lessons/${c.id}`), 204);
    const res = await call(admin, 'delete', `/admin/sections/${section.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SECTION_NOT_EMPTY');

    // Course delete is blocked by the learning history.
    const del = await call(admin, 'delete', `/admin/courses/${courseId}`);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('HAS_FINANCIAL_HISTORY');
  });

  it('audit-logs curriculum changes', async () => {
    const courseId = await newCourse();
    const section = await addSection(courseId, 'S');
    const lesson = await addLesson(section.id, 'L');
    const actions = await prisma.auditLog.findMany({
      where: { entityId: { in: [section.id, lesson.id] } },
      select: { action: true },
    });
    expect(actions.map((a) => a.action).sort()).toEqual(['lesson.create', 'section.create']);
    await prisma.auditLog.deleteMany({ where: { entityId: { in: [section.id, lesson.id] } } });
  });
});

describe('concurrent curriculum writes', () => {
  // Every write locks the course row, so parallel appends, moves and deletes queue up and the
  // positions stay 0..n-1 with no duplicates (the schema has no unique constraint to help).
  it('keeps section and lesson positions contiguous under parallel requests', async () => {
    const courseId = await newCourse();
    const token = await fetchCsrfToken(admin);
    const send = (method: 'post' | 'delete', path: string, body?: object) => {
      const req = admin[method](`${API}${path}`).set('X-CSRF-Token', token);
      return body === undefined ? req : req.send(body);
    };

    const created = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        send('post', `/admin/courses/${courseId}/sections`, { title: `S${i}` }),
      ),
    );
    expect(created.map((res) => res.status)).toEqual(Array(5).fill(201));
    let db = await dbPositions(courseId);
    expectContiguous(db.map((s) => s.position));
    const [first, second] = db;

    const lessons = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        send('post', `/admin/sections/${i % 2 ? second!.id : first!.id}/lessons`, {
          title: `L${i}`,
          type: 'TEXT',
        }),
      ),
    );
    expect(lessons.map((res) => res.status)).toEqual(Array(6).fill(201));
    db = await dbPositions(courseId);
    expectContiguous(db[0]!.lessons.map((l) => l.position));
    expectContiguous(db[1]!.lessons.map((l) => l.position));

    // Moves into the first section at position 0 racing an append there, then deletes racing
    // appends. (Batches of three: the test database pool has three connections, and requests
    // queued longer than Prisma's transaction wait limit would fail for that reason alone.)
    const fromSecond = db[1]!.lessons.map((l) => l.id);
    const moves = await Promise.all([
      send('post', `/admin/lessons/${fromSecond[0]}/move`, {
        targetSectionId: first!.id,
        position: 0,
      }),
      send('post', `/admin/lessons/${fromSecond[1]}/move`, {
        targetSectionId: first!.id,
        position: 0,
      }),
      send('post', `/admin/sections/${first!.id}/lessons`, { title: 'Late', type: 'TEXT' }),
    ]);
    expect(moves.map((res) => res.status)).toEqual([200, 200, 201]);
    const deletes = await Promise.all([
      send('delete', `/admin/lessons/${db[0]!.lessons[0]!.id}`),
      send('delete', `/admin/sections/${db[4]!.id}`),
      send('post', `/admin/courses/${courseId}/sections`, { title: 'Late section' }),
    ]);
    expect(deletes.map((res) => res.status)).toEqual([204, 204, 201]);

    db = await dbPositions(courseId);
    expect(db).toHaveLength(5);
    expectContiguous(db.map((s) => s.position));
    expect(db[0]!.lessons).toHaveLength(5);
    expect(db[1]!.lessons).toHaveLength(1);
    for (const section of db) expectContiguous(section.lessons.map((l) => l.position));
  });
});
