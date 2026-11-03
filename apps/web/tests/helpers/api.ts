import type { AuthUser } from '@avp/shared';
import { vi } from 'vitest';

export interface ApiCall {
  method: string;
  /** Path below /api/v1, without the query string. */
  path: string;
  /** The query string, e.g. to check URL-synced filters. */
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
}

type HandlerResult = Response | { status?: number; body?: unknown };
/** A fixed result, or a function of the call (async to hold a response back). */
type Handler = HandlerResult | ((call: ApiCall) => HandlerResult | Promise<HandlerResult>);

export const TEST_CSRF_TOKEN = 'test-csrf-token';

export const STUDENT: AuthUser = {
  id: 'user-student',
  name: 'Asha Student',
  email: 'asha@example.com',
  role: 'STUDENT',
  emailVerified: true,
};

export const ADMIN: AuthUser = {
  id: 'user-admin',
  name: 'Ravi Admin',
  email: 'ravi@example.com',
  role: 'ADMIN',
  emailVerified: true,
};

export function jsonResponse(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function apiErrorResponse(
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): Response {
  return jsonResponse(status, { error: { code, message, requestId: 'req-test', ...extra } });
}

/**
 * Stubs global fetch with a tiny router keyed by "METHOD /path" (path below /api/v1).
 * GET /auth/csrf and GET /auth/me (signed out) answer by default; unknown routes get a 404.
 */
export function mockApi(handlers: Record<string, Handler> = {}) {
  const routes: Record<string, Handler> = {
    'GET /auth/csrf': { body: { data: { csrfToken: TEST_CSRF_TOKEN } } },
    'GET /auth/me': { body: { data: { user: null } } },
    ...handlers,
  };
  const calls: ApiCall[] = [];

  const fetchMock = vi.fn((input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost');
    const call: ApiCall = {
      method: (init.method ?? 'GET').toUpperCase(),
      path: url.pathname.replace(/^\/api\/v1/, ''),
      query: url.searchParams,
      headers: new Headers(init.headers),
      body:
        typeof init.body === 'string'
          ? JSON.parse(init.body)
          : init.body instanceof FormData
            ? init.body
            : undefined,
    };
    calls.push(call);

    const handler = routes[`${call.method} ${call.path}`];
    if (handler === undefined) {
      return Promise.resolve(apiErrorResponse(404, 'NOT_FOUND', 'Route not found'));
    }
    return Promise.resolve(typeof handler === 'function' ? handler(call) : handler).then(
      (result) =>
        result instanceof Response ? result : jsonResponse(result.status ?? 200, result.body),
    );
  });

  vi.stubGlobal('fetch', fetchMock);
  return {
    calls,
    fetchMock,
    /** The recorded calls to one route. */
    callsTo: (method: string, path: string) =>
      calls.filter((call) => call.method === method && call.path === path),
  };
}

export function signedInAs(user: AuthUser | null): Record<string, Handler> {
  return { 'GET /auth/me': { body: { data: { user } } } };
}
