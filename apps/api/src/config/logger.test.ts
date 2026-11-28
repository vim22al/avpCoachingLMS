import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { errorSerializer, REDACT_PATHS, serializeErrorSafely } from './logger.js';

function capture() {
  const lines: string[] = [];
  const logger = pino(
    { redact: { paths: REDACT_PATHS, censor: '[REDACTED]' } },
    { write: (line: string) => lines.push(line) },
  );
  return { logger, text: () => lines.join('') };
}

describe('log redaction', () => {
  it('censors provider secrets, signatures and env secrets at the top level and one level down', () => {
    const { logger, text } = capture();
    logger.info({
      SESSION_SECRET: 'S1-session',
      config: {
        keySecret: 'S2-razorpay',
        webhookSecret: 'S3-webhook',
        apiToken: 'S4-cloudflare',
        signingKeyPem: 'S5-pem',
        secretAccessKey: 'S6-s3',
        accessKeyId: 'S7-s3id',
      },
      env: { RAZORPAY_KEY_SECRET: 'S8', OBJECT_STORAGE_SECRET_KEY: 'S9', DATABASE_URL: 'S10' },
      webhook: { rawBody: 'S11-body', signature: 'S12-sig' },
      request: { headers: { authorization: 'Bearer S13', Authorization: 'Basic S14' } },
      SMTP_PASSWORD: 'S15-mailbox',
      mail: { SMTP_PASSWORD: 'S16-mailbox' },
      orderId: 'kept-visible',
    });
    const out = text();
    for (let i = 1; i <= 16; i += 1) expect(out).not.toMatch(new RegExp(`S${i}\b`));
    expect(out).toContain('kept-visible');
    expect(out).toContain('[REDACTED]');
  });
});

describe('production error serializer', () => {
  const stored = 'student@example.com';
  // Shaped like Prisma's own messages, which print the call with its arguments.
  const validationError = () =>
    new Prisma.PrismaClientValidationError(
      `Invalid \`prisma.user.findUnique()\` invocation:\n\n{\n  where: {\n    email: "${stored}"\n  }\n}\n\nUnknown argument \`emial\`.`,
      { clientVersion: 'test' },
    );
  const duplicateError = () =>
    new Prisma.PrismaClientKnownRequestError(`Duplicate entry '${stored}' for key 'email'`, {
      code: 'P2002',
      clientVersion: 'test',
      meta: { driverAdapterError: { cause: { originalMessage: `Duplicate entry '${stored}'` } } },
    });

  it('keeps only the class, code and stack frames of database errors', () => {
    for (const err of [validationError(), duplicateError()]) {
      const out = JSON.stringify(serializeErrorSafely(err));
      expect(out).not.toContain(stored);
      expect(out).toContain(err.name);
      expect(out).toMatch(/\bat /);
    }
    expect(serializeErrorSafely(duplicateError())).toEqual({
      type: 'PrismaClientKnownRequestError',
      code: 'P2002',
      stack: expect.any(String),
    });
  });

  it("hides a database error's data when it is another error's cause, and behind pino-http", () => {
    const wrapped = new Error('Certificate issue failed', { cause: validationError() });
    const out = JSON.stringify(serializeErrorSafely(wrapped));
    expect(out).toContain('Certificate issue failed');
    expect(out).toContain('PrismaClientValidationError');
    expect(out).not.toContain(stored);
    // pino-http serializes the error with pino's serializer first and hands over the result.
    const viaHttp = pino.stdSerializers.wrapErrorSerializer(
      (serialized) => serializeErrorSafely(serialized) as Record<string, unknown>,
    )(validationError());
    expect(JSON.stringify(viaHttp)).not.toContain(stored);
  });

  it('serializes other errors as pino does, and only production hides database messages', () => {
    expect(serializeErrorSafely(new Error('visible message'))).toMatchObject({
      type: 'Error',
      message: 'visible message',
    });
    const production = errorSerializer({ NODE_ENV: 'production' });
    const development = errorSerializer({ NODE_ENV: 'development' });
    expect(JSON.stringify(production(validationError()))).not.toContain(stored);
    expect(JSON.stringify(development(validationError()))).toContain(stored);
  });

  it('is what a production logger writes', () => {
    const lines: string[] = [];
    const logger = pino(
      { serializers: { err: errorSerializer({ NODE_ENV: 'production' }) } },
      { write: (line: string) => lines.push(line) },
    );
    logger.error({ err: duplicateError() }, 'Unhandled error');
    expect(lines.join('')).toContain('P2002');
    expect(lines.join('')).not.toContain(stored);
  });
});
