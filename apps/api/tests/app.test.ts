import express from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { errorHandler } from '../src/middleware/error-handler.js';
import { AppError } from '../src/utils/app-error.js';
import { MemoryEmailProvider } from '../src/providers/email/memory-email-provider.js';
import { MockPaymentGateway } from '../src/providers/payment/mock-payment-gateway.js';
import { LocalDiskStorage } from '../src/providers/storage/local-disk-storage.js';
import { MockVideoProvider } from '../src/providers/video/mock-video-provider.js';
import {
  buildTestApp,
  getTestPrisma,
  TEST_ENV_SOURCE,
  TEST_STORAGE_DIR,
} from './helpers/test-app.js';

describe('API error handling', () => {
  it('returns the JSON error envelope for unknown API routes', async () => {
    const res = await request(buildTestApp()).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: 'Route not found' });
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('rejects malformed JSON with a validation error and no stack trace', async () => {
    const res = await request(buildTestApp())
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body)).not.toMatch(/at .*\.js:\d+/);
  });

  it('rejects JSON bodies over the 100 KB limit', async () => {
    const res = await request(buildTestApp())
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ data: 'x'.repeat(110 * 1024) }));

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('drops a download header when the route fails, so the error is not saved as a file', async () => {
    const app = express();
    app.get('/report.csv', (_req, res) => {
      res.setHeader('Content-Disposition', 'attachment; filename="report.csv"');
      throw new AppError(400, 'VALIDATION_ERROR', 'The range is too long');
    });
    app.use(errorHandler);
    const res = await request(app).get('/report.csv');
    expect(res.status).toBe(400);
    expect(res.headers['content-disposition']).toBeUndefined();
    expect(res.body.error.message).toBe('The range is too long');
  });

  it('answers 4xx, not 500, to requests Express itself rejects', async () => {
    const app = buildTestApp();
    // A malformed %-escape in a path parameter.
    const badEscape = await request(app).get('/api/v1/courses/%E0%A4%A');
    expect(badEscape.status).toBe(400);
    expect(badEscape.body.error.code).toBe('VALIDATION_ERROR');
    // A JSON body in a charset the parser does not support (it accepts only utf-*).
    const badCharset = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json; charset=latin1')
      .send('{}');
    expect(badCharset.status).toBe(415);
    expect(badCharset.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });
});

describe('request IDs', () => {
  it('reuses a well-formed incoming X-Request-Id', async () => {
    const res = await request(buildTestApp())
      .get('/api/v1/health')
      .set('X-Request-Id', 'proxy-request-1234');

    expect(res.headers['x-request-id']).toBe('proxy-request-1234');
  });

  it('replaces a malformed incoming X-Request-Id', async () => {
    const res = await request(buildTestApp())
      .get('/api/v1/health')
      .set('X-Request-Id', '<script>alert(1)</script>');

    expect(res.headers['x-request-id']).not.toContain('<script>');
  });
});

describe('request logging', () => {
  it('never writes a query-string token to the access log', async () => {
    const lines: string[] = [];
    const app = createApp({
      env: parseEnv(TEST_ENV_SOURCE),
      logger: pino({ level: 'info' }, { write: (line: string) => lines.push(line) }),
      prisma: getTestPrisma(),
      emailProvider: new MemoryEmailProvider(),
      storage: new LocalDiskStorage(TEST_STORAGE_DIR),
      videoProvider: new MockVideoProvider(),
      paymentGateway: new MockPaymentGateway(),
      checkDatabase: () => Promise.resolve(),
    });
    const secret = 'SECRET-reset-token-0123456789abcdefghijklmnop';

    await request(app).get(`/api/v1/auth/me?token=${secret}&page=2`);

    const log = lines.join('');
    expect(log).toContain('/api/v1/auth/me?token=[REDACTED]&page=2');
    expect(log).not.toContain(secret);
  });
});

describe('security headers and CORS', () => {
  it('sets hardening headers and hides the framework', async () => {
    const res = await request(buildTestApp()).get('/api/v1/health');

    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });

  it('allows only the payment, video player and upload hosts it needs', async () => {
    const res = await request(
      buildTestApp({ env: { CLOUDFLARE_STREAM_CUSTOMER_CODE: 'abc123' } }),
    ).get('/api/v1/health');
    const csp = String(res.headers['content-security-policy']);

    expect(csp).toContain(
      "script-src 'self' https://checkout.razorpay.com https://www.youtube.com https://embed.cloudflarestream.com;",
    );
    expect(csp).toMatch(
      /frame-src 'self' https:\/\/api\.razorpay\.com https:\/\/checkout\.razorpay\.com https:\/\/www\.youtube-nocookie\.com https:\/\/www\.youtube\.com https:\/\/customer-abc123\.cloudflarestream\.com;/,
    );
    const connectSrc = csp.split(';').find((directive) => directive.startsWith('connect-src '));
    expect(connectSrc).toBe(
      "connect-src 'self' https://*.cloudflarestream.com https://*.videodelivery.net https://lumberjack.razorpay.com",
    );
    // docs/SECURITY.md §10: no page of ours may be framed, not even by ourselves.
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers['x-frame-options']).toBe('DENY');
  });

  function appWithEnv(overrides: Partial<ReturnType<typeof parseEnv>>) {
    // A production-mode env object, built directly: parseEnv would (rightly) refuse the mock
    // providers this test app uses.
    const env = { ...parseEnv(TEST_ENV_SOURCE), ...overrides };
    return createApp({
      env,
      logger: pino({ level: 'silent' }),
      prisma: getTestPrisma(),
      emailProvider: new MemoryEmailProvider(),
      storage: new LocalDiskStorage(TEST_STORAGE_DIR),
      videoProvider: new MockVideoProvider(),
      paymentGateway: new MockPaymentGateway(),
      checkDatabase: () => Promise.resolve(),
    });
  }

  it('sends HSTS in production only, without includeSubDomains until it is switched on', async () => {
    const dev = await request(buildTestApp()).get('/api/v1/health');
    expect(dev.headers['strict-transport-security']).toBeUndefined();

    const prod = await request(
      appWithEnv({ NODE_ENV: 'production', APP_URL: 'https://www.example.com' }),
    ).get('/api/v1/health');
    expect(prod.headers['strict-transport-security']).toBe('max-age=31536000');

    const prodSubdomains = await request(
      appWithEnv({
        NODE_ENV: 'production',
        APP_URL: 'https://www.example.com',
        HSTS_INCLUDE_SUBDOMAINS: true,
      }),
    ).get('/api/v1/health');
    expect(prodSubdomains.headers['strict-transport-security']).toBe(
      'max-age=31536000; includeSubDomains',
    );
  });

  it('sends no CORS headers in the default same-origin setup', async () => {
    const res = await request(buildTestApp())
      .get('/api/v1/health')
      .set('Origin', 'https://evil.example');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows only configured origins when CORS is enabled', async () => {
    const app = buildTestApp({ env: { CORS_ALLOWED_ORIGINS: 'https://www.example.com' } });

    const allowed = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'https://www.example.com');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://www.example.com');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const denied = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});
