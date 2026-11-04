import express from 'express';
import type { Logger } from 'pino';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { untrustedProxyWarning } from './proxy-check.js';

function appWithWarning() {
  const warn = vi.fn();
  const app = express();
  app.use(untrustedProxyWarning({ warn } as unknown as Logger));
  app.get('/ping', (_req, res) => {
    res.json({ ok: true });
  });
  return { app, warn };
}

describe('untrustedProxyWarning', () => {
  it('warns once, on the first request a proxy forwarded', async () => {
    const { app, warn } = appWithWarning();
    expect((await request(app).get('/ping')).status).toBe(200);
    expect(warn).not.toHaveBeenCalled();

    const forwarded = await request(app).get('/ping').set('X-Forwarded-For', '203.0.113.7');
    expect(forwarded.status).toBe(200);
    await request(app).get('/ping').set('X-Forwarded-For', '203.0.113.8');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toMatch(/TRUST_PROXY_HOPS/);
  });
});
