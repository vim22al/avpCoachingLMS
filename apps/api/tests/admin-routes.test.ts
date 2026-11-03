import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminRouterRegistry } from '../src/modules/admin/admin.router.js';
import {
  API,
  type Agent,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  fetchCsrfToken,
  newAgent,
  signedInAgent,
} from './helpers/auth.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// Shapes of Express 5 (router@2) internals that the walk relies on.
interface LayerLike {
  handle: unknown;
  route?: { path: string | string[]; methods: Record<string, boolean | undefined> };
}
interface RouterLike {
  stack: LayerLike[];
}

function isRouter(value: unknown): value is RouterLike {
  return (
    typeof value === 'function' && Array.isArray((value as unknown as { stack?: unknown }).stack)
  );
}

function findAdminRoot(router: RouterLike): RouterLike | undefined {
  for (const layer of router.stack) {
    if (!isRouter(layer.handle)) continue;
    if (adminRouterRegistry.roots.has(layer.handle as never)) return layer.handle;
    const nested = findAdminRoot(layer.handle);
    if (nested) return nested;
  }
  return undefined;
}

interface AdminRoute {
  method: string;
  path: string;
}

/** Every method + concrete path under the admin router, including registered sub-routers. */
function enumerateAdminRoutes(router: RouterLike, prefix = ''): AdminRoute[] {
  const routes: AdminRoute[] = [];
  for (const layer of router.stack) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const path of paths) {
        for (const [method, enabled] of Object.entries(layer.route.methods)) {
          if (!enabled) continue;
          routes.push({ method: method === '_all' ? 'get' : method, path: prefix + path });
        }
      }
    } else if (isRouter(layer.handle)) {
      const mountPath = adminRouterRegistry.mounts.get(layer.handle as never);
      if (!mountPath) {
        throw new Error('Admin sub-router mounted without mountAdminRouter(); cannot enumerate it');
      }
      routes.push(...enumerateAdminRoutes(layer.handle, prefix + mountPath));
    }
  }
  return routes;
}

// Express 5 path syntax: `:param`, `*splat`, `{optional}`.
function concretePath(pattern: string): string {
  return pattern
    .replace(/[{}]/g, '')
    .replace(/:\w+/g, '0190a0b0-0000-7000-8000-000000000000')
    .replace(/\*\w+/g, 'anything');
}

async function send(agent: Agent, route: AdminRoute, csrfToken: string) {
  const url = `${API}/admin${concretePath(route.path)}`;
  const method = route.method as 'get' | 'post' | 'put' | 'patch' | 'delete' | 'head' | 'options';
  return agent[method](url).set('X-CSRF-Token', csrfToken).send({});
}

const { app, prisma } = buildTestAppWithDeps();
const emailFor = emailFactory('admin-routes');
const studentEmail = emailFor('student');
const adminEmail = emailFor('admin');
let routes: AdminRoute[];

beforeAll(async () => {
  const root = findAdminRoot((app as Express & { router: RouterLike }).router);
  if (!root) throw new Error('Admin router is not mounted');
  routes = enumerateAdminRoutes(root);
  await createTestUser(prisma, { email: studentEmail });
  await createTestUser(prisma, { email: adminEmail, role: 'ADMIN' });
});

afterAll(async () => {
  await deleteTestUsers(prisma, [studentEmail, adminEmail]);
  await disconnectTestPrisma();
});

describe('every /admin route (enumerated from the router)', () => {
  it('finds the admin routes', () => {
    expect(routes.length).toBeGreaterThan(0);
    expect(routes).toContainEqual({ method: 'get', path: '/ping' });
  });

  it('includes the catalogue routes mounted through mountAdminRouter', () => {
    expect(routes).toEqual(
      expect.arrayContaining([
        { method: 'get', path: '/categories/' },
        { method: 'put', path: '/categories/order' },
        { method: 'delete', path: '/categories/:categoryId' },
        { method: 'post', path: '/courses/' },
        { method: 'patch', path: '/courses/:courseId' },
        { method: 'post', path: '/courses/:courseId/publish' },
        { method: 'post', path: '/courses/:courseId/thumbnail' },
        { method: 'put', path: '/courses/:courseId/sections/order' },
        { method: 'delete', path: '/sections/:sectionId' },
        { method: 'put', path: '/sections/:sectionId/lessons/order' },
        { method: 'post', path: '/lessons/:lessonId/move' },
        { method: 'get', path: '/enrollments/' },
        { method: 'post', path: '/enrollments/' },
        { method: 'post', path: '/enrollments/:enrollmentId/revoke' },
        { method: 'post', path: '/enrollments/:enrollmentId/extend' },
        { method: 'get', path: '/lessons/:lessonId/resources' },
        { method: 'post', path: '/lessons/:lessonId/resources' },
        { method: 'delete', path: '/resources/:resourceId' },
      ]),
    );
  });

  it('includes the Phase 9 admin routes (overview, students, content, support, audit)', () => {
    expect(routes).toEqual(
      expect.arrayContaining([
        { method: 'get', path: '/overview' },
        { method: 'get', path: '/students/' },
        { method: 'get', path: '/students/:userId' },
        { method: 'post', path: '/students/:userId/suspend' },
        { method: 'post', path: '/students/:userId/reactivate' },
        { method: 'delete', path: '/students/:userId/sessions' },
        { method: 'delete', path: '/students/:userId/sessions/:sessionId' },
        { method: 'post', path: '/students/:userId/password-reset' },
        { method: 'post', path: '/students/:userId/device-reset' },
        { method: 'post', path: '/students/:userId/resend-verification' },
        { method: 'get', path: '/site/' },
        { method: 'put', path: '/site/' },
        { method: 'put', path: '/site/featured-courses' },
        { method: 'post', path: '/media/' },
        { method: 'get', path: '/pages/' },
        { method: 'put', path: '/pages/:slug' },
        { method: 'delete', path: '/pages/:slug' },
        { method: 'post', path: '/testimonials/' },
        { method: 'put', path: '/testimonials/order' },
        { method: 'patch', path: '/testimonials/:testimonialId' },
        { method: 'get', path: '/leads/' },
        { method: 'delete', path: '/leads/:leadId' },
        { method: 'get', path: '/settings/' },
        { method: 'patch', path: '/settings/' },
        { method: 'get', path: '/support/tickets' },
        { method: 'post', path: '/support/tickets/:ticketId/messages' },
        { method: 'patch', path: '/support/tickets/:ticketId' },
        { method: 'get', path: '/audit-logs/' },
      ]),
    );
    // ping + 6 category + 13 course + 4 section + 4 lesson routes.
    expect(routes.length).toBeGreaterThanOrEqual(28);
  });

  it('includes the Phase 10 admin routes (reports, announcements, quizzes, certificates)', () => {
    expect(routes).toEqual(
      expect.arrayContaining([
        { method: 'get', path: '/reports/revenue' },
        { method: 'get', path: '/reports/revenue.csv' },
        { method: 'get', path: '/reports/enrollments' },
        { method: 'get', path: '/reports/enrollments.csv' },
        { method: 'get', path: '/reports/students/activity' },
        { method: 'get', path: '/reports/students/activity.csv' },
        { method: 'get', path: '/reports/refunds' },
        { method: 'get', path: '/reports/refunds.csv' },
        { method: 'get', path: '/reports/courses' },
        { method: 'get', path: '/reports/courses.csv' },
        { method: 'get', path: '/reports/completion' },
        { method: 'get', path: '/reports/completion.csv' },
        { method: 'get', path: '/announcements/' },
        { method: 'post', path: '/announcements/' },
        { method: 'get', path: '/lessons/:lessonId/quiz' },
        { method: 'put', path: '/lessons/:lessonId/quiz' },
        { method: 'delete', path: '/lessons/:lessonId/quiz' },
        { method: 'get', path: '/certificates/' },
        { method: 'post', path: '/certificates/:certificateId/revoke' },
      ]),
    );
  });

  it('rejects anonymous visitors with 401', async () => {
    const agent = newAgent(app);
    const token = await fetchCsrfToken(agent);
    for (const route of routes) {
      const res = await send(agent, route, token);
      expect({ route, status: res.status, code: res.body?.error?.code }).toEqual({
        route,
        status: 401,
        code: 'UNAUTHENTICATED',
      });
    }
  });

  it('rejects students with 403', async () => {
    const agent = await signedInAgent(app, studentEmail);
    const token = await fetchCsrfToken(agent);
    for (const route of routes) {
      const res = await send(agent, route, token);
      expect({ route, status: res.status, code: res.body?.error?.code }).toEqual({
        route,
        status: 403,
        code: 'FORBIDDEN',
      });
    }
  });

  it('guards unknown admin paths too, so they do not reveal what exists', async () => {
    const res = await newAgent(app).get(`${API}/admin/no-such-thing`);
    expect(res.status).toBe(401);
  });

  it('lets an admin through', async () => {
    const agent = await signedInAgent(app, adminEmail);
    const res = await agent.get(`${API}/admin/ping`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { ok: true } });
  });
});
