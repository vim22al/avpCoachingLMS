import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp } from './helpers/test-app.js';

describe('GET /api/v1/health', () => {
  it('reports the API is up without exposing internals', async () => {
    const res = await request(buildTestApp()).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toMatch(/^[\w-]{8,64}$/);
  });
});

describe('GET /api/v1/health/ready', () => {
  it('returns ok when the database check passes', async () => {
    const res = await request(buildTestApp()).get('/api/v1/health/ready');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('returns 503 with no error details when the database check fails', async () => {
    const app = buildTestApp({
      checkDatabase: () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5:3306')),
    });
    const res = await request(app).get('/api/v1/health/ready');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'unavailable' });
    expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');
  });
});
