import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiData, apiRequest, clearCsrfToken, getCsrfToken } from './api-client';

function mockFetch(response: Response | Error) {
  const fn = vi.fn(() =>
    response instanceof Error ? Promise.reject(response) : Promise.resolve(response),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('apiRequest', () => {
  it('calls the versioned API path and returns parsed JSON', async () => {
    const fetchMock = mockFetch(new Response(JSON.stringify({ status: 'ok' }), { status: 200 }));

    await expect(apiRequest('/health')).resolves.toEqual({ status: 'ok' });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/health',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
  });

  it('turns the API error envelope into an ApiError', async () => {
    mockFetch(
      new Response(
        JSON.stringify({
          error: { code: 'NOT_FOUND', message: 'Route not found', requestId: 'req-12345678' },
        }),
        { status: 404 },
      ),
    );

    const error = await apiRequest('/missing').catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Route not found',
      requestId: 'req-12345678',
    });
  });

  it('hides non-JSON server errors behind a generic message', async () => {
    mockFetch(new Response('<html>Bad gateway</html>', { status: 502 }));

    await expect(apiRequest('/health')).rejects.toMatchObject({
      status: 502,
      code: 'UNKNOWN_ERROR',
    });
  });

  it('reports network failures as NETWORK_ERROR', async () => {
    mockFetch(new TypeError('Failed to fetch'));

    await expect(apiRequest('/health')).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });
});

describe('CSRF handling', () => {
  function csrfResponse(token: string) {
    return new Response(JSON.stringify({ data: { csrfToken: token } }), { status: 200 });
  }

  function csrfInvalid() {
    return new Response(
      JSON.stringify({ error: { code: 'CSRF_INVALID', message: 'Invalid CSRF token' } }),
      { status: 403 },
    );
  }

  function headerOf(call: unknown[], name: string): string | null {
    return new Headers((call[1] as RequestInit).headers).get(name);
  }

  it('attaches the token to unsafe methods and reuses it', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(csrfResponse('token-1'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/auth/logout', { method: 'POST' });
    await apiRequest('/me/sessions/abc', { method: 'DELETE' });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/auth/csrf');
    expect(headerOf(fetchMock.mock.calls[1]!, 'X-CSRF-Token')).toBe('token-1');
    expect(headerOf(fetchMock.mock.calls[2]!, 'X-CSRF-Token')).toBe('token-1');
  });

  it('does not fetch or send a token for GET requests', async () => {
    const fetchMock = mockFetch(new Response(JSON.stringify({ data: { user: null } })));

    await apiRequest('/auth/me');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(headerOf(fetchMock.mock.calls[0]!, 'X-CSRF-Token')).toBeNull();
  });

  it('sends JSON bodies with a JSON content type', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(csrfResponse('token-1'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/auth/verify-email', { method: 'POST', json: { token: 'abc' } });

    const init = fetchMock.mock.calls[1]![1] as RequestInit;
    expect(init.body).toBe('{"token":"abc"}');
    expect(headerOf(fetchMock.mock.calls[1]!, 'Content-Type')).toBe('application/json');
  });

  it('refreshes the token and retries once on 403 CSRF_INVALID', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(csrfResponse('stale'))
      .mockResolvedValueOnce(csrfInvalid())
      .mockResolvedValueOnce(csrfResponse('fresh'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { ok: true } })));
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiData('/thing', { method: 'PATCH', json: {} })).resolves.toEqual({ ok: true });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(headerOf(fetchMock.mock.calls[1]!, 'X-CSRF-Token')).toBe('stale');
    expect(headerOf(fetchMock.mock.calls[3]!, 'X-CSRF-Token')).toBe('fresh');
  });

  it('gives up after one retry', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(csrfResponse('one'))
      .mockResolvedValueOnce(csrfInvalid())
      .mockResolvedValueOnce(csrfResponse('two'))
      .mockResolvedValueOnce(csrfInvalid());
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiRequest('/thing', { method: 'POST' })).rejects.toMatchObject({
      status: 403,
      code: 'CSRF_INVALID',
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('fetches a new token after clearCsrfToken (login and logout)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(csrfResponse('anonymous'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { user: {} } })))
      .mockResolvedValueOnce(csrfResponse('session'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/auth/login', { method: 'POST', json: {} });
    clearCsrfToken();
    await expect(getCsrfToken()).resolves.toBe('session');
    await apiRequest('/auth/logout', { method: 'POST' });

    expect(headerOf(fetchMock.mock.calls[1]!, 'X-CSRF-Token')).toBe('anonymous');
    expect(headerOf(fetchMock.mock.calls[3]!, 'X-CSRF-Token')).toBe('session');
  });

  it('shares one token request between concurrent calls', async () => {
    const fetchMock = mockFetch(csrfResponse('shared'));

    const tokens = await Promise.all([getCsrfToken(), getCsrfToken()]);

    expect(tokens).toEqual(['shared', 'shared']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('exposes the devices listed in DEVICE_LIMIT_REACHED', async () => {
    const devices = [{ label: 'Chrome on Windows', lastSeenAt: '2026-10-25T10:00:00.000Z' }];
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(csrfResponse('token'))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              error: { code: 'DEVICE_LIMIT_REACHED', message: 'Device limit reached', devices },
            }),
            { status: 403 },
          ),
        ),
    );

    const error = await apiRequest('/auth/login', { method: 'POST', json: {} }).catch(
      (err: unknown) => err,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: 'DEVICE_LIMIT_REACHED', devices });
  });
});
