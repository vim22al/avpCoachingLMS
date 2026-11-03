import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import type { PrismaClient } from '../../src/lib/prisma.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { TEST_ORIGIN } from './test-app.js';

export type Agent = ReturnType<typeof request.agent>;

export const TEST_PASSWORD = 'a long test passphrase';
export const API = '/api/v1';
export const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

const hashCache = new Map<string, Promise<string>>();
function cachedHash(password: string): Promise<string> {
  let hash = hashCache.get(password);
  if (!hash) {
    hash = hashPassword(password);
    hashCache.set(password, hash);
  }
  return hash;
}

/** Unique emails per test file run, so files and reruns never collide in lms_test. */
export function emailFactory(prefix: string): (label: string) => string {
  const runId = randomUUID().slice(0, 8);
  return (label) => `${prefix}-${label}-${runId}@example.test`;
}

export interface TestUserInput {
  email: string;
  name?: string;
  password?: string;
  role?: 'ADMIN' | 'STUDENT';
  status?: 'ACTIVE' | 'SUSPENDED';
  verified?: boolean;
}

/** Inserts a user directly (no HTTP), for tests that start from an existing account. */
export async function createTestUser(prisma: PrismaClient, input: TestUserInput) {
  return prisma.user.create({
    data: {
      email: input.email,
      name: input.name ?? 'Test Student',
      passwordHash: await cachedHash(input.password ?? TEST_PASSWORD),
      role: input.role ?? 'STUDENT',
      status: input.status ?? 'ACTIVE',
      emailVerifiedAt: input.verified === false ? null : new Date(),
    },
  });
}

/** Removes test users by email and everything that references them. */
export async function deleteTestUsers(prisma: PrismaClient, emails: string[]): Promise<void> {
  const users = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { id: true },
  });
  const ids = users.map((user) => user.id);
  await prisma.auditLog.deleteMany({
    where: { OR: [{ actorUserId: { in: ids } }, { entityId: { in: ids } }] },
  });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

/** A browser-like client: keeps cookies and sends the site's Origin and a User-Agent. */
export function newAgent(app: Express): Agent {
  return request.agent(app).set('Origin', TEST_ORIGIN).set('User-Agent', BROWSER_UA);
}

export async function fetchCsrfToken(agent: Agent): Promise<string> {
  const res = await agent.get(`${API}/auth/csrf`).expect(200);
  return (res.body as { data: { csrfToken: string } }).data.csrfToken;
}

/** POST with a fresh CSRF token for the agent's current state (anonymous or signed in). */
export async function postWithCsrf(agent: Agent, path: string, body?: object) {
  const token = await fetchCsrfToken(agent);
  const req = agent.post(`${API}${path}`).set('X-CSRF-Token', token);
  return body === undefined ? req : req.send(body);
}

export async function loginAgent(
  agent: Agent,
  email: string,
  password = TEST_PASSWORD,
): Promise<request.Response> {
  return postWithCsrf(agent, '/auth/login', { email, password });
}

/** Signs a new agent in and fails the test if login does not succeed. */
export async function signedInAgent(
  app: Express,
  email: string,
  password = TEST_PASSWORD,
): Promise<Agent> {
  const agent = newAgent(app);
  const res = await loginAgent(agent, email, password);
  if (res.status !== 200) {
    throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return agent;
}

/** The Set-Cookie header lines of a response. */
export function setCookies(res: request.Response): string[] {
  const header = res.headers['set-cookie'] as string[] | string | undefined;
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

export function cookieLine(res: request.Response, name: string): string | undefined {
  return setCookies(res).find((line) => line.startsWith(`${name}=`));
}

/** The token from the last link in an email body (`#token=…`). */
export function tokenFromEmail(text: string): string {
  const match = /[#?&]token=([A-Za-z0-9_-]+)/.exec(text);
  if (!match?.[1]) throw new Error('No token link in email');
  return match[1];
}

/** Asserts a status, showing the error body when it does not match. */
export function expectStatus(res: request.Response, status: number): request.Response {
  if (res.status !== status) {
    throw new Error(`Expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
  }
  return res;
}
