import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../../src/lib/prisma.js';
import { API, fetchCsrfToken, type Agent } from './auth.js';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** Sends a request with a fresh CSRF token for the agent (unsafe methods need one). */
export async function call(agent: Agent, method: Method, path: string, body?: object) {
  // Fetch the token first: a supertest request must not wait while another one runs.
  const token = method === 'get' ? null : await fetchCsrfToken(agent);
  const req = agent[method](`${API}${path}`);
  if (token) req.set('X-CSRF-Token', token);
  return body === undefined ? req : req.send(body);
}

/** A slug unique to this test run, so files and reruns never collide in lms_test. */
export function slugFactory(prefix: string): (label: string) => string {
  const runId = randomUUID().slice(0, 8);
  return (label) => `${prefix}-${label}-${runId}`;
}

/** Removes courses (with curriculum, assignments and any order fixtures) by id. */
export async function deleteTestCourses(prisma: PrismaClient, courseIds: string[]): Promise<void> {
  if (courseIds.length === 0) return;
  const items = await prisma.orderItem.findMany({
    where: { courseId: { in: courseIds } },
    select: { orderId: true },
  });
  const orderIds = items.map((item) => item.orderId);
  await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  await prisma.enrollment.deleteMany({ where: { courseId: { in: courseIds } } });
  await prisma.lessonProgress.deleteMany({ where: { lesson: { courseId: { in: courseIds } } } });
  await prisma.lessonResource.deleteMany({ where: { lesson: { courseId: { in: courseIds } } } });
  await prisma.lesson.deleteMany({ where: { courseId: { in: courseIds } } });
  await prisma.courseSection.deleteMany({ where: { courseId: { in: courseIds } } });
  await prisma.course.deleteMany({ where: { id: { in: courseIds } } });
  await prisma.auditLog.deleteMany({ where: { entityId: { in: courseIds } } });
}
