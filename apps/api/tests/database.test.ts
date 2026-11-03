import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '../src/lib/prisma.js';
import { TEST_DATABASE_URL } from './helpers/test-database.js';

const prisma = createPrismaClient({
  DATABASE_URL: TEST_DATABASE_URL,
  DATABASE_CONNECTION_LIMIT: 2,
});
const runId = randomUUID().slice(0, 8);

const createdUserIds: string[] = [];
const createdCourseIds: string[] = [];

afterAll(async () => {
  await prisma.enrollment.deleteMany({ where: { userId: { in: createdUserIds } } });
  await prisma.course.deleteMany({ where: { id: { in: createdCourseIds } } });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.$disconnect();
});

function courseData(overrides: { pricePaise?: number; salePricePaise?: number | null } = {}) {
  return {
    slug: `test-course-${runId}-${randomUUID().slice(0, 8)}`,
    title: 'Integration test course',
    shortDescription: 'Created by the database integration test',
    descriptionHtml: '<p>Test</p>',
    learningOutcomes: [],
    requirements: [],
    targetAudience: [],
    faqs: [],
    pricePaise: 49_900,
    ...overrides,
  };
}

describe('MySQL via Prisma driver adapter', () => {
  it('connects and runs a query', async () => {
    const rows = await prisma.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`;
    expect(Number(rows[0]?.ok)).toBe(1);
  });

  it('rejects a negative course price (CHECK constraint)', async () => {
    await expect(prisma.course.create({ data: courseData({ pricePaise: -1 }) })).rejects.toThrow();
  });

  it('rejects a sale price that is not below the regular price (CHECK constraint)', async () => {
    await expect(
      prisma.course.create({ data: courseData({ pricePaise: 10_000, salePricePaise: 10_000 }) }),
    ).rejects.toThrow();
  });

  it('allows only one ACTIVE enrollment per student and course (activeKey)', async () => {
    const user = await prisma.user.create({
      data: {
        email: `db-test-${runId}@example.test`,
        passwordHash: 'not-a-real-hash',
        name: 'DB Test',
      },
    });
    createdUserIds.push(user.id);
    const course = await prisma.course.create({ data: courseData() });
    createdCourseIds.push(course.id);
    const activeKey = `${user.id}:${course.id}`;

    await prisma.enrollment.create({
      data: { userId: user.id, courseId: course.id, source: 'MANUAL', activeKey },
    });
    await expect(
      prisma.enrollment.create({
        data: { userId: user.id, courseId: course.id, source: 'MANUAL', activeKey },
      }),
    ).rejects.toThrow();

    // A revoked enrollment releases the key, so history rows can coexist with a new active one.
    await prisma.enrollment.updateMany({
      where: { activeKey },
      data: { status: 'REVOKED', activeKey: null, revokedAt: new Date() },
    });
    await prisma.enrollment.create({
      data: { userId: user.id, courseId: course.id, source: 'MANUAL', activeKey },
    });
    expect(await prisma.enrollment.count({ where: { userId: user.id } })).toBe(2);
  });
});
