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

export function createLogger(env: Pick<Env, 'NODE_ENV' | 'LOG_LEVEL'>): Logger {
  const usePretty = env.NODE_ENV === 'development';
  return pino({
    level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    base: { service: 'lms-api' },
    ...(usePretty
      ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss' } } }
      : {}),
  });
}
