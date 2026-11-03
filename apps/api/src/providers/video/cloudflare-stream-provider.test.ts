import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CloudflareStreamProvider, mapStreamState } from './cloudflare-stream-provider.js';
import { signStreamWebhook } from './stream-webhook.js';
import { VideoProviderError } from './video-provider.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM_BASE64 = Buffer.from(
  privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(),
).toString('base64');

const ACCOUNT = '0123456789abcdef0123456789abcdef';
const UID = 'ea95132c15732412d22c1476fa83f27a';
const API_TOKEN = 'api-token-that-must-not-leak';

const CONFIG = {
  accountId: ACCOUNT,
  apiToken: API_TOKEN,
  customerCode: 'f33zs165nr7gyfy4',
  signingKeyId: '8f926b2b01f383510284a2e3d9a3fb5f',
  signingKeyPemBase64: PEM_BASE64,
  webhookSecret: 'whsec',
};

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(response: () => Response) {
  const calls: Call[] = [];
  const fn = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(response());
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const headerOf = (call: Call, name: string) => (call.init.headers as Record<string, string>)[name];

function decodeMetadata(value: string): Record<string, string | null> {
  const entries = value.split(',').map((pair): [string, string | null] => {
    const [key = '', encoded] = pair.split(' ');
    return [key, encoded === undefined ? null : Buffer.from(encoded, 'base64').toString()];
  });
  return Object.fromEntries(entries);
}

describe('CloudflareStreamProvider', () => {
  it('refuses a signing key that is not a base64 PEM', () => {
    expect(
      () => new CloudflareStreamProvider({ ...CONFIG, signingKeyPemBase64: 'bm90IGEga2V5' }),
    ).toThrow(/SIGNING_KEY_PEM_BASE64/);
  });

  it('creates a tus direct upload that requires signed URLs', async () => {
    const { fn, calls } = fakeFetch(
      () =>
        new Response(null, {
          status: 201,
          headers: {
            Location: `https://upload.cloudflarestream.com/tus/${UID}?tusv2=true`,
            'stream-media-id': UID,
          },
        }),
    );
    const provider = new CloudflareStreamProvider(CONFIG, fn);
    const upload = await provider.createUpload({
      title: 'Lesson 1 — intro',
      uploadLengthBytes: 123_456_789,
      maxDurationSeconds: 3600,
      expiresAt: new Date('2026-11-01T10:30:00.123Z'),
    });

    expect(upload).toEqual({
      providerVideoId: UID,
      uploadUrl: `https://upload.cloudflarestream.com/tus/${UID}?tusv2=true`,
      protocol: 'tus',
    });
    const [call] = calls;
    expect(call?.url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/stream?direct_user=true`,
    );
    expect(call?.init.method).toBe('POST');
    expect(headerOf(call!, 'Authorization')).toBe(`Bearer ${API_TOKEN}`);
    expect(headerOf(call!, 'Tus-Resumable')).toBe('1.0.0');
    expect(headerOf(call!, 'Upload-Length')).toBe('123456789');
    expect(decodeMetadata(headerOf(call!, 'Upload-Metadata')!)).toEqual({
      name: 'Lesson 1 — intro',
      requiresignedurls: null,
      maxDurationSeconds: '3600',
      expiry: '2026-11-01T10:30:00Z',
    });
  });

  it('reports a refused upload without leaking the API token', async () => {
    const { fn } = fakeFetch(() => new Response('{"success":false}', { status: 403 }));
    const provider = new CloudflareStreamProvider(CONFIG, fn);
    const error = await provider
      .createUpload({
        title: 't',
        uploadLengthBytes: 1,
        maxDurationSeconds: 60,
        expiresAt: new Date(),
      })
      .catch((err: unknown) => err);
    expect(error).toBeInstanceOf(VideoProviderError);
    expect((error as Error).message).toContain('403');
    expect((error as Error).message).not.toContain(API_TOKEN);
  });

  it('rejects an upload response with an unexpected video id', async () => {
    const { fn } = fakeFetch(
      () =>
        new Response(null, {
          status: 201,
          headers: { Location: 'https://upload.example/x', 'stream-media-id': '../admin' },
        }),
    );
    const provider = new CloudflareStreamProvider(CONFIG, fn);
    await expect(
      provider.createUpload({
        title: 't',
        uploadLengthBytes: 1,
        maxDurationSeconds: 60,
        expiresAt: new Date(),
      }),
    ).rejects.toBeInstanceOf(VideoProviderError);
  });

  it('maps the video state, duration and thumbnail', async () => {
    const { fn, calls } = fakeFetch(() =>
      Response.json({
        success: true,
        result: {
          uid: UID,
          readyToStream: true,
          status: { state: 'ready' },
          duration: 125.6,
          thumbnail: `https://customer-x.cloudflarestream.com/${UID}/thumbnails/thumbnail.jpg`,
        },
      }),
    );
    const provider = new CloudflareStreamProvider(CONFIG, fn);
    expect(await provider.getVideoState(UID)).toEqual({
      status: 'READY',
      durationSeconds: 126,
      thumbnailUrl: `https://customer-x.cloudflarestream.com/${UID}/thumbnails/thumbnail.jpg`,
      errorReason: null,
    });
    expect(calls[0]?.url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/stream/${UID}`,
    );
  });

  it('reports processing errors with their reason, and unknown videos as null', async () => {
    let response = () =>
      Response.json({
        result: {
          status: {
            state: 'error',
            errorReasonCode: 'ERR_NON_VIDEO',
            errorReasonText: 'Not a video',
          },
          duration: -1,
        },
      });
    const provider = new CloudflareStreamProvider(CONFIG, () => Promise.resolve(response()));
    expect(await provider.getVideoState(UID)).toMatchObject({
      status: 'ERROR',
      durationSeconds: null,
      errorReason: 'ERR_NON_VIDEO: Not a video',
    });
    response = () => new Response('{}', { status: 404 });
    expect(await provider.getVideoState(UID)).toBeNull();
    response = () => new Response('{}', { status: 500 });
    await expect(provider.getVideoState(UID)).rejects.toBeInstanceOf(VideoProviderError);
  });

  it('treats a video that is already gone as deleted', async () => {
    const { fn, calls } = fakeFetch(() => new Response('{}', { status: 404 }));
    await new CloudflareStreamProvider(CONFIG, fn).deleteVideo(UID);
    expect(calls[0]?.init.method).toBe('DELETE');
    const failing = fakeFetch(() => new Response('{}', { status: 500 }));
    await expect(new CloudflareStreamProvider(CONFIG, failing.fn).deleteVideo(UID)).rejects.toThrow(
      VideoProviderError,
    );
  });

  it('wraps network failures', async () => {
    const provider = new CloudflareStreamProvider(CONFIG, () =>
      Promise.reject(new TypeError('fetch failed')),
    );
    await expect(provider.getVideoState(UID)).rejects.toThrow(/could not be reached/);
  });

  it('signs an RS256 playback token for the video that Cloudflare can verify', async () => {
    const provider = new CloudflareStreamProvider(CONFIG);
    const expiresAt = new Date(Date.now() + 2 * 3600_000);
    const access = await provider.createPlaybackAccess(UID, expiresAt);
    if (access.provider !== 'cloudflare') throw new Error('expected a cloudflare token');

    const [header, payload, signature] = access.token.split('.');
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({
      alg: 'RS256',
      kid: CONFIG.signingKeyId,
    });
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString()) as Record<
      string,
      number | string
    >;
    expect(claims.sub).toBe(UID);
    expect(claims.kid).toBe(CONFIG.signingKeyId);
    expect(claims.exp).toBe(Math.floor(expiresAt.getTime() / 1000));
    expect(Number(claims.nbf)).toBeLessThanOrEqual(Date.now() / 1000);
    expect(
      verify(
        'sha256',
        Buffer.from(`${header}.${payload}`),
        publicKey,
        Buffer.from(signature!, 'base64url'),
      ),
    ).toBe(true);
    expect(access.iframeUrl).toBe(
      `https://customer-f33zs165nr7gyfy4.cloudflarestream.com/${access.token}/iframe`,
    );
    expect(access.expiresAt).toBe(expiresAt.toISOString());
  });

  it('verifies webhooks with its own secret', () => {
    const provider = new CloudflareStreamProvider(CONFIG);
    const raw = Buffer.from(JSON.stringify({ uid: UID, status: { state: 'ready' } }));
    const now = new Date();
    const header = signStreamWebhook('whsec', Math.floor(now.getTime() / 1000), raw);
    expect(provider.verifyWebhook(raw, header, now).providerVideoId).toBe(UID);
  });
});

describe('mapStreamState', () => {
  it.each([
    [{ status: { state: 'pendingupload' } }, 'PENDING_UPLOAD'],
    [{ status: { state: 'downloading' } }, 'PROCESSING'],
    [{ status: { state: 'queued' } }, 'PROCESSING'],
    [{ status: { state: 'inprogress' } }, 'PROCESSING'],
    [{ readyToStream: true, status: { state: 'inprogress' } }, 'READY'],
    [{ status: { state: 'ready' } }, 'READY'],
    [{ status: { state: 'error' } }, 'ERROR'],
    [{ readyToStream: true, status: { state: 'error' } }, 'ERROR'],
    [{}, 'PENDING_UPLOAD'],
  ])('%j → %s', (video, status) => {
    expect(mapStreamState(video)).toBe(status);
  });
});
