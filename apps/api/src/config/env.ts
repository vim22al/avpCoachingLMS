import { z } from 'zod';

const commaSeparatedOrigins = z
  .string()
  .default('')
  .transform((value, ctx) => {
    const origins = value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    for (const origin of origins) {
      let parsed: URL;
      try {
        parsed = new URL(origin);
      } catch {
        ctx.addIssue({ code: 'custom', message: `"${origin}" is not a valid origin` });
        continue;
      }
      if (parsed.origin !== origin) {
        ctx.addIssue({
          code: 'custom',
          message: `"${origin}" must be a bare origin like https://example.com`,
        });
      }
    }
    return origins;
  });

// Used only when SESSION_SECRET is unset outside production, so local setups keep working.
// Production refuses to start with it (see superRefine below).
export const DEV_SESSION_SECRET = 'dev-only-insecure-session-secret-do-not-use-in-production';

// 'console' writes emails to the log (development only); 'smtp' sends through a mailbox such as
// Hostinger Email (owner decision D4).
const EMAIL_PROVIDERS = ['console', 'smtp'] as const;
const DEV_ONLY_EMAIL_PROVIDERS: ReadonlySet<string> = new Set(['console']);

const SMTP_VARIABLES = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD'] as const;

/** The bare, lower-cased address of a sender such as `AVP Learning <no-reply@example.com>`. */
function senderAddress(from: string): string {
  return (/<([^<>]*)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase();
}

// 'local' keeps files on this machine's disk (development and tests only); 's3' is any
// S3-compatible object store — Cloudflare R2 recommended (owner decision D5).
const STORAGE_DRIVERS = ['local', 's3'] as const;
const DEV_ONLY_STORAGE_DRIVERS: ReadonlySet<string> = new Set(['local']);

const OBJECT_STORAGE_VARIABLES = [
  'OBJECT_STORAGE_ENDPOINT',
  'OBJECT_STORAGE_BUCKET',
  'OBJECT_STORAGE_ACCESS_KEY',
  'OBJECT_STORAGE_SECRET_KEY',
] as const;

// 'mock' stands in for Cloudflare Stream in development and tests (no upload, nothing to play);
// production refuses it.
const VIDEO_PROVIDERS = ['mock', 'cloudflare'] as const;
const DEV_ONLY_VIDEO_PROVIDERS: ReadonlySet<string> = new Set(['mock']);

const CLOUDFLARE_STREAM_VARIABLES = [
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_STREAM_API_TOKEN',
  'CLOUDFLARE_STREAM_CUSTOMER_CODE',
  'CLOUDFLARE_STREAM_SIGNING_KEY_ID',
  'CLOUDFLARE_STREAM_SIGNING_KEY_PEM_BASE64',
  'CLOUDFLARE_STREAM_WEBHOOK_SECRET',
] as const;

// 'mock' stands in for Razorpay in development and tests (signs with test secrets, takes no
// money); production refuses it. 'razorpay' needs all three RAZORPAY_* values.
const PAYMENT_GATEWAYS = ['mock', 'razorpay'] as const;
const DEV_ONLY_PAYMENT_GATEWAYS: ReadonlySet<string> = new Set(['mock']);

const RAZORPAY_VARIABLES = [
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
] as const;

/** True for an https URL on a real host, i.e. a site that is on the internet. */
function isPublicHttpsUrl(value: string): boolean {
  // An invalid APP_URL has its own validation issue; this check must not throw on it.
  if (!URL.canParse(value)) return false;
  const { protocol, hostname } = new URL(value);
  const local =
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.test');
  return protocol === 'https:' && !local;
}

const optionalSecret = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined);

const booleanFlag = (defaultValue: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(defaultValue)
    .transform((value) => value === 'true');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    APP_URL: z.url(),
    CORS_ALLOWED_ORIGINS: commaSeparatedOrigins,
    // Reverse proxies in front of Node (Nginx = 1). Client IPs — and so every per-IP rate limit
    // — depend on it, so production must state it; elsewhere an empty value means 0.
    TRUST_PROXY_HOPS: z
      .string()
      .optional()
      .transform((value) => value?.trim() || undefined)
      .pipe(
        z
          .string()
          .regex(/^[0-5]$/, 'must be a whole number from 0 to 5')
          .transform(Number)
          .optional(),
      ),
    LOG_LEVEL: z
      .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])
      .default('info'),
    WEB_DIST_DIR: z
      .string()
      .optional()
      .transform((value) => value?.trim() || undefined),
    DATABASE_URL: z.string().regex(/^mysql:\/\//, 'must be a mysql:// connection URL'),
    DATABASE_CONNECTION_LIMIT: z.coerce.number().int().min(1).max(50).default(5),
    // Brand name used in emails until site settings take over (Phase 9).
    APP_NAME: z.string().trim().min(1).max(60).default('AVP Learning'),
    // Signs CSRF tokens. At least 32 characters of randomness; required in production.
    SESSION_SECRET: z
      .string()
      .optional()
      .transform((value) => value?.trim() || undefined)
      .pipe(z.string().min(32, 'must be at least 32 characters').optional()),
    // Only when the API is served from a subdomain; empty for the same-origin deployment.
    COOKIE_DOMAIN: z
      .string()
      .optional()
      .transform((value) => value?.trim() || undefined),
    EMAIL_PROVIDER: z.enum(EMAIL_PROVIDERS).default('console'),
    // With smtp, use the mailbox SMTP_USER signs in as (Hostinger rejects other senders).
    EMAIL_FROM_ADDRESS: z
      .string()
      .trim()
      .min(3)
      .max(200)
      .default('AVP Learning <no-reply@localhost>'),
    // EMAIL_PROVIDER=smtp. Hostinger Email: smtp.hostinger.com, port 465, the full mailbox
    // address as user. Port 465 uses TLS from the start; other ports must offer STARTTLS.
    SMTP_HOST: optionalSecret.pipe(
      z
        .string()
        .regex(/^[A-Za-z0-9.-]+$/, 'must be a host name only, e.g. smtp.hostinger.com')
        .optional(),
    ),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(465),
    SMTP_USER: optionalSecret,
    SMTP_PASSWORD: optionalSecret,
    // File storage for course thumbnails now, lesson resources later (docs/ARCHITECTURE.md).
    STORAGE_DRIVER: z.enum(STORAGE_DRIVERS).default('local'),
    // Folder of the local driver, relative to the API's working directory (apps/api).
    STORAGE_LOCAL_DIR: z
      .string()
      .optional()
      .transform((value) => value?.trim() || 'storage-dev'),
    // S3-compatible object storage (STORAGE_DRIVER=s3); all but REGION are required then. The
    // bucket stays private: thumbnails are served through the API's media route, resources
    // through short-lived signed URLs.
    OBJECT_STORAGE_ENDPOINT: optionalSecret.pipe(z.url('must be a URL').optional()),
    OBJECT_STORAGE_BUCKET: optionalSecret.pipe(
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be a bucket name')
        .optional(),
    ),
    OBJECT_STORAGE_ACCESS_KEY: optionalSecret,
    OBJECT_STORAGE_SECRET_KEY: optionalSecret,
    OBJECT_STORAGE_REGION: z
      .string()
      .optional()
      .transform((value) => value?.trim() || 'auto'),
    // Largest lesson resource upload (PDF / image), in MB (docs/SECURITY.md §6).
    RESOURCE_MAX_MB: z.coerce.number().int().min(1).max(500).default(50),
    // Video uploads and signed playback (docs/ARCHITECTURE.md §5). All CLOUDFLARE_* values are
    // required when VIDEO_PROVIDER=cloudflare.
    VIDEO_PROVIDER: z.enum(VIDEO_PROVIDERS).default('mock'),
    CLOUDFLARE_ACCOUNT_ID: optionalSecret.pipe(
      z
        .string()
        .regex(/^[a-f0-9]{32}$/, 'must be the 32-character account id')
        .optional(),
    ),
    CLOUDFLARE_STREAM_API_TOKEN: optionalSecret,
    // The <CODE> in https://customer-<CODE>.cloudflarestream.com
    CLOUDFLARE_STREAM_CUSTOMER_CODE: optionalSecret.pipe(
      z
        .string()
        .regex(/^[a-z0-9]+$/, 'must be the code only, e.g. "f33zs165nr7gyfy4"')
        .optional(),
    ),
    CLOUDFLARE_STREAM_SIGNING_KEY_ID: optionalSecret,
    // The `pem` value returned when the signing key was created (already base64).
    CLOUDFLARE_STREAM_SIGNING_KEY_PEM_BASE64: optionalSecret,
    CLOUDFLARE_STREAM_WEBHOOK_SECRET: optionalSecret,
    // How long an admin's upload link stays valid (docs/SECURITY.md §9 recommends 30 minutes).
    VIDEO_UPLOAD_URL_TTL_MINUTES: z.coerce.number().int().min(2).max(360).default(30),
    // Signed playback tokens; the player asks for a new one when it runs out (≤ 2 h).
    VIDEO_PLAYBACK_TOKEN_TTL_MINUTES: z.coerce.number().int().min(5).max(120).default(120),
    // true → embeds use youtube-nocookie.com (privacy-enhanced mode).
    YOUTUBE_EMBED_PRIVACY_MODE: booleanFlag('true'),
    // Payments (docs/ARCHITECTURE.md §6). Key id + secret from Razorpay Dashboard → Account &
    // Settings → API Keys; the webhook secret is the one typed when adding the webhook.
    PAYMENT_GATEWAY: z.enum(PAYMENT_GATEWAYS).default('mock'),
    RAZORPAY_KEY_ID: optionalSecret.pipe(
      z
        .string()
        .regex(/^rzp_(test|live)_[A-Za-z0-9]+$/, 'must look like rzp_test_… or rzp_live_…')
        .optional(),
    ),
    RAZORPAY_KEY_SECRET: optionalSecret,
    RAZORPAY_WEBHOOK_SECRET: optionalSecret,
    // Production refuses rzp_test_ keys: a test payment moves no money but still enrolls the
    // student. `true` allows them for a trial run on the server before launch (DEPLOYMENT.md).
    RAZORPAY_ALLOW_TEST_KEYS: booleanFlag('false'),
    // HSTS `includeSubDomains` (production only). Turn on once every subdomain of the site's
    // domain serves https (docs/SECURITY.md §10).
    HSTS_INCLUDE_SUBDOMAINS: booleanFlag('false'),
    // Turning rate limits off is for automated tests only; production refuses it.
    RATE_LIMIT_ENABLED: booleanFlag('true'),
  })
  .superRefine((env, ctx) => {
    if (env.VIDEO_PROVIDER === 'cloudflare') {
      for (const name of CLOUDFLARE_STREAM_VARIABLES) {
        if (!env[name]) {
          ctx.addIssue({
            code: 'custom',
            path: [name],
            message: 'is required when VIDEO_PROVIDER=cloudflare',
          });
        }
      }
    }
    if (env.PAYMENT_GATEWAY === 'razorpay') {
      for (const name of RAZORPAY_VARIABLES) {
        if (!env[name]) {
          ctx.addIssue({
            code: 'custom',
            path: [name],
            message: 'is required when PAYMENT_GATEWAY=razorpay',
          });
        }
      }
    }
    if (env.EMAIL_PROVIDER === 'smtp') {
      for (const name of SMTP_VARIABLES) {
        if (!env[name]) {
          ctx.addIssue({
            code: 'custom',
            path: [name],
            message: 'is required when EMAIL_PROVIDER=smtp',
          });
        }
      }
      // Hostinger Email (D4) rejects mail from any address but the signed-in mailbox. A mismatch
      // would pass startup and fail every send, and verification/reset emails are not retried.
      // Checked only when SMTP_USER is a mailbox address: other SMTP services may sign in with a
      // plain user name.
      if (
        env.SMTP_USER?.includes('@') &&
        senderAddress(env.EMAIL_FROM_ADDRESS) !== env.SMTP_USER.toLowerCase()
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['EMAIL_FROM_ADDRESS'],
          message: 'must be the SMTP_USER mailbox when EMAIL_PROVIDER=smtp (others are rejected)',
        });
      }
    }
    if (env.STORAGE_DRIVER === 's3') {
      for (const name of OBJECT_STORAGE_VARIABLES) {
        if (!env[name]) {
          ctx.addIssue({
            code: 'custom',
            path: [name],
            message: 'is required when STORAGE_DRIVER=s3',
          });
        }
      }
    }
    // NODE_ENV defaults to development, which switches every production check off (mock
    // payments, console email, no HSTS). A public https APP_URL means this is the live site, so a
    // missing NODE_ENV, or NODE_ENV=development copied from .env.example, must stop the start.
    if (env.NODE_ENV !== 'production' && isPublicHttpsUrl(env.APP_URL)) {
      ctx.addIssue({
        code: 'custom',
        path: ['NODE_ENV'],
        message:
          'must be production when APP_URL is a public https address ' +
          '(development mode switches the production checks off)',
      });
    }
    if (env.NODE_ENV === 'production' && !env.APP_URL.startsWith('https://')) {
      ctx.addIssue({ code: 'custom', path: ['APP_URL'], message: 'must use https in production' });
    }
    // These origins may call the API with the session cookie and pass the CSRF origin check;
    // over plain http anyone on the network could act as them.
    if (
      env.NODE_ENV === 'production' &&
      env.CORS_ALLOWED_ORIGINS.some((origin) => !origin.startsWith('https://'))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ALLOWED_ORIGINS'],
        message: 'must list https origins only in production',
      });
    }
    if (env.NODE_ENV === 'production') {
      if (env.TRUST_PROXY_HOPS === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['TRUST_PROXY_HOPS'],
          message:
            'must be set in production: 1 behind one reverse proxy such as Nginx, ' +
            '0 only when Node faces the internet directly',
        });
      }
      if (!env.WEB_DIST_DIR) {
        // Without it only the API runs: no pages, no SEO tags, while /health/ready stays green.
        ctx.addIssue({
          code: 'custom',
          path: ['WEB_DIST_DIR'],
          message: 'must be set in production to the built web app folder (apps/web/dist)',
        });
      }
      if (!env.SESSION_SECRET || env.SESSION_SECRET === DEV_SESSION_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['SESSION_SECRET'],
          message: 'must be set to a unique random value in production',
        });
      }
      if (DEV_ONLY_EMAIL_PROVIDERS.has(env.EMAIL_PROVIDER)) {
        ctx.addIssue({
          code: 'custom',
          path: ['EMAIL_PROVIDER'],
          message: 'the console provider is for development only',
        });
      }
      if (/@localhost>?$/i.test(env.EMAIL_FROM_ADDRESS)) {
        ctx.addIssue({
          code: 'custom',
          path: ['EMAIL_FROM_ADDRESS'],
          message: 'must be a real address on the site domain in production',
        });
      }
      if (DEV_ONLY_STORAGE_DRIVERS.has(env.STORAGE_DRIVER)) {
        ctx.addIssue({
          code: 'custom',
          path: ['STORAGE_DRIVER'],
          message: 'the local storage driver is for development only',
        });
      }
      if (DEV_ONLY_VIDEO_PROVIDERS.has(env.VIDEO_PROVIDER)) {
        ctx.addIssue({
          code: 'custom',
          path: ['VIDEO_PROVIDER'],
          message: 'the mock video provider is for development only',
        });
      }
      if (DEV_ONLY_PAYMENT_GATEWAYS.has(env.PAYMENT_GATEWAY)) {
        ctx.addIssue({
          code: 'custom',
          path: ['PAYMENT_GATEWAY'],
          message: 'the mock payment gateway is for development only',
        });
      }
      if (env.RAZORPAY_KEY_ID?.startsWith('rzp_test_') && !env.RAZORPAY_ALLOW_TEST_KEYS) {
        ctx.addIssue({
          code: 'custom',
          path: ['RAZORPAY_KEY_ID'],
          message:
            'is a test-mode key: test payments move no money but still enroll students. ' +
            'Use rzp_live_ keys, or set RAZORPAY_ALLOW_TEST_KEYS=true for a trial run before launch',
        });
      }
      if (!env.RATE_LIMIT_ENABLED) {
        ctx.addIssue({
          code: 'custom',
          path: ['RATE_LIMIT_ENABLED'],
          message: 'rate limits cannot be disabled in production',
        });
      }
    }
  })
  .transform((env) => ({
    ...env,
    SESSION_SECRET: env.SESSION_SECRET ?? DEV_SESSION_SECRET,
    TRUST_PROXY_HOPS: env.TRUST_PROXY_HOPS ?? 0,
  }));

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid environment configuration:\n  - ${problems.join('\n  - ')}`);
    this.name = 'EnvValidationError';
  }
}

/**
 * Validates configuration at startup. Error messages name the variable and the rule,
 * never the value, so secrets cannot leak into logs.
 */
export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  return result.data;
}
