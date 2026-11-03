import {
  API_BASE_PATH,
  apiErrorBodySchema,
  type ApiErrorDetail,
  type DeviceLimitDevice,
} from '@avp/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: ApiErrorDetail[] = [],
    readonly requestId?: string,
    /** Only set on DEVICE_LIMIT_REACHED: the account's signed-in devices. */
    readonly devices: DeviceLimitDevice[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiRequestInit extends RequestInit {
  /** Serialised as the JSON request body. */
  json?: unknown;
}

const NETWORK_ERROR_MESSAGE = 'Could not reach the server. Check your connection and try again.';
const GENERIC_ERROR_MESSAGE = 'Something went wrong. Please try again.';

// The API requires X-CSRF-Token on these (docs/API.md §1).
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

async function send<T>(path: string, init: ApiRequestInit): Promise<T> {
  const { json, ...rest } = init;
  const headers = new Headers(rest.headers);
  headers.set('Accept', 'application/json');
  const body = json !== undefined ? JSON.stringify(json) : rest.body;
  // FormData sets its own multipart Content-Type (with the boundary), so leave it alone.
  if (
    body !== undefined &&
    body !== null &&
    !(body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_PATH}${path}`, {
      ...rest,
      body,
      headers,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', NETWORK_ERROR_MESSAGE);
  }

  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : undefined;
  } catch {
    payload = undefined;
  }

  if (!response.ok) {
    const parsed = apiErrorBodySchema.safeParse(payload);
    if (parsed.success) {
      const { code, message, details, requestId, devices } = parsed.data.error;
      // The session is gone, so any token tied to it is useless now.
      if (code === 'SESSION_EXPIRED') clearCsrfToken();
      throw new ApiError(response.status, code, message, details, requestId, devices);
    }
    throw new ApiError(response.status, 'UNKNOWN_ERROR', GENERIC_ERROR_MESSAGE);
  }

  return payload as T;
}

// ─────────────── CSRF token (docs/SECURITY.md §4) ───────────────
// One token is cached in memory and shared by all requests. It changes on login and logout,
// so those flows call clearCsrfToken(); a stale token is also refreshed once on 403 CSRF_INVALID.

let csrfToken: string | null = null;
let csrfRequest: Promise<string> | null = null;
// Bumped by clearCsrfToken() so a fetch that was already in flight can't store an old token.
let csrfGeneration = 0;

export function clearCsrfToken(): void {
  csrfToken = null;
  csrfRequest = null;
  csrfGeneration += 1;
}

/** Returns the cached CSRF token, fetching one from GET /auth/csrf when needed. */
export function getCsrfToken(): Promise<string> {
  if (csrfToken) return Promise.resolve(csrfToken);
  if (csrfRequest) return csrfRequest;

  const generation = csrfGeneration;
  const request = send<{ data?: { csrfToken?: unknown } }>('/auth/csrf', { method: 'GET' }).then(
    (body) => {
      const token = body.data?.csrfToken;
      if (typeof token !== 'string' || token === '') {
        throw new ApiError(500, 'UNKNOWN_ERROR', GENERIC_ERROR_MESSAGE);
      }
      if (generation === csrfGeneration) csrfToken = token;
      return token;
    },
  );
  csrfRequest = request;
  // Forget a failed request so the next call tries again.
  request.then(
    () => {
      if (csrfRequest === request) csrfRequest = null;
    },
    () => {
      if (csrfRequest === request) csrfRequest = null;
    },
  );
  return request;
}

function withCsrf(init: ApiRequestInit, token: string): ApiRequestInit {
  const headers = new Headers(init.headers);
  headers.set('X-CSRF-Token', token);
  return { ...init, headers };
}

/**
 * Thin fetch wrapper for the LMS API. Cookies are sent automatically (same origin), unsafe
 * methods carry the CSRF token, and errors are normalised to ApiError so UI code can show
 * `error.message` safely.
 */
export async function apiRequest<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  if (!UNSAFE_METHODS.has(method)) {
    return send<T>(path, init);
  }

  try {
    return await send<T>(path, withCsrf(init, await getCsrfToken()));
  } catch (error) {
    // The token may have rotated (e.g. a login in another tab): fetch a new one and retry once.
    if (error instanceof ApiError && error.code === 'CSRF_INVALID') {
      clearCsrfToken();
      return send<T>(path, withCsrf(init, await getCsrfToken()));
    }
    throw error;
  }
}

/** Like apiRequest, but unwraps the `{ data }` success envelope. */
export async function apiData<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const body = await apiRequest<{ data: T }>(path, init);
  return body.data;
}

/** True when `error` is an ApiError with one of the given codes. */
export function isApiError(error: unknown, ...codes: string[]): error is ApiError {
  return error instanceof ApiError && (codes.length === 0 || codes.includes(error.code));
}
