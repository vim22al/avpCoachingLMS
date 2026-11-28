import { pino, type Logger } from 'pino';
import type { Env } from './env.js';

// Secrets read from the environment. The config object is never logged; these paths are a
// second line of defence should an env-shaped object end up in a log call (top level or nested).
const ENV_SECRETS = [
  'SESSION_SECRET',
  'DATABASE_URL',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  'CLOUDFLARE_STREAM_API_TOKEN',
  'CLOUDFLARE_STREAM_SIGNING_KEY_PEM_BASE64',
  'CLOUDFLARE_STREAM_WEBHOOK_SECRET',
  'OBJECT_STORAGE_ACCESS_KEY',
  'OBJECT_STORAGE_SECRET_KEY',
  'SMTP_PASSWORD',
];

// Field names of credentials, one-time tokens and signatures in provider configs, request
// bodies and errors (Razorpay, Cloudflare Stream, S3/R2, webhooks).
const SECRET_FIELDS = [
  'password',
  'newPassword',
  'currentPassword',
  'passwordHash',
  'token',
  'tokenHash',
  'csrfToken',
  'csrfSecret',
  'secret',
  'apiToken',
  'keySecret',
  'webhookSecret',
  'signingKeyPem',
  'accessKeyId',
  'secretAccessKey',
  'sessionToken',
  'credentials',
  'signature',
  'razorpay_signature',
  'rawBody',
];

// Anything that could carry credentials or one-time tokens is censored before it is written.
// `*.x` matches one level below the root, so each name is listed at both depths.
export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-csrf-token"]',
  'req.headers["x-razorpay-signature"]',
  'req.headers["webhook-signature"]',
  'res.headers["set-cookie"]',
  '*.headers.authorization',
  '*.headers.Authorization',
  ...[...SECRET_FIELDS, ...ENV_SECRETS].flatMap((name) => [name, `*.${name}`]),
];

// Database errors can quote the query's data: a Prisma validation error prints the whole call
// with its arguments, and MySQL's duplicate-key message names the duplicate value.
const DATABASE_ERROR_NAME = /^(PrismaClient\w*Error|DriverAdapterError|SqlError)$/;
const MAX_CAUSE_DEPTH = 5;

function isDatabaseError(value: unknown): value is Error & { code?: unknown } {
  return value instanceof Error && DATABASE_ERROR_NAME.test(value.name);
}

function hasDatabaseCause(err: Error, depth = 0): boolean {
  const { cause } = err;
  if (!(cause instanceof Error) || depth >= MAX_CAUSE_DEPTH) return false;
  return isDatabaseError(cause) || hasDatabaseCause(cause, depth + 1);
}

/** pino's serialized error, which keeps the error itself in the non-enumerable `raw`. */
function isSerializedError(value: unknown): value is { raw: unknown } {
  return typeof value === 'object' && value !== null && !(value instanceof Error) && 'raw' in value;
}

/**
 * The production `err` serializer: a database error keeps only its class, its code and its
 * stack frames (also when it is another error's `cause`), so no query data reaches the logs.
 * Every other error is serialized as pino does it.
 */
export function serializeErrorSafely(value: unknown): unknown {
  // pino-http applies pino's serializer first and hands over its result.
  const err = isSerializedError(value) ? value.raw : value;
  if (isDatabaseError(err)) {
    const frames = (err.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
    return { type: err.name, code: err.code, stack: frames.join('\n') };
  }
  if (err instanceof Error && hasDatabaseCause(err)) {
    // pino's serializer would copy the cause's message into this error's message and stack.
    const { name: type, message, stack } = err;
    return { type, message, stack, cause: serializeErrorSafely(err.cause) };
  }
  return value === err ? pino.stdSerializers.err(err as Error) : value;
}

/** The `err` serializer for the environment; pino-http needs it too (request-logger.ts). */
export function errorSerializer(env: Pick<Env, 'NODE_ENV'>): (err: unknown) => unknown {
  return env.NODE_ENV === 'production'
    ? serializeErrorSafely
    : (err) => pino.stdSerializers.err(err as Error);
}

export function createLogger(env: Pick<Env, 'NODE_ENV' | 'LOG_LEVEL'>): Logger {
  const usePretty = env.NODE_ENV === 'development';
  return pino({
    level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    serializers: { err: errorSerializer(env) },
    base: { service: 'lms-api' },
    ...(usePretty
      ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss' } } }
      : {}),
  });
}
