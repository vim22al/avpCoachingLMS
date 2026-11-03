import express from 'express';
import { pino } from 'pino';
import { pinoHttp } from 'pino-http';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { errorHandler } from './error-handler.js';

function appThrowing(err: unknown) {
  const app = express();
  app.use(pinoHttp({ logger: pino({ level: 'silent' }) }));
  app.get('/boom', () => {
    throw err;
  });
  app.use(errorHandler);
  return app;
}

const known = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('database message with internals', {
    code,
    clientVersion: 'test',
    ...(meta ? { meta } : {}),
  });

describe('errorHandler', () => {
  it.each([
    ['P2028 transaction could not start in time', known('P2028')],
    ['P2024 pool timeout', known('P2024')],
    ['P2034 deadlock after retries', known('P2034')],
    [
      'driver pool timeout (45028)',
      known('P2039', { driverAdapterError: { cause: { originalCode: '45028', kind: 'mysql' } } }),
    ],
    [
      'lock wait timeout (1205)',
      known('P2010', { driverAdapterError: { cause: { originalCode: '1205', kind: 'mysql' } } }),
    ],
  ])('answers a busy database (%s) with 503 SERVICE_BUSY and Retry-After', async (_label, err) => {
    const res = await request(appThrowing(err)).get('/boom');

    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('2');
    expect(res.body.error.code).toBe('SERVICE_BUSY');
    expect(JSON.stringify(res.body)).not.toContain('internals');
  });

  it('keeps other database errors as a generic 500 without internals', async () => {
    const res = await request(appThrowing(known('P2003'))).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('internals');
    expect(JSON.stringify(res.body)).not.toMatch(/at .*\.[jt]s:\d+/);
  });
});
