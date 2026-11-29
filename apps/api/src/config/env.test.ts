import { describe, expect, it } from 'vitest';
import { DEV_SESSION_SECRET, EnvValidationError, parseEnv } from './env.js';

const VALID = {
  APP_URL: 'http://localhost:5173',
  DATABASE_URL: 'mysql://user:super-secret-password@localhost:3306/lms',
};

describe('parseEnv', () => {
  it('applies defaults', () => {
    const env = parseEnv(VALID);
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      CORS_ALLOWED_ORIGINS: [],
      TRUST_PROXY_HOPS: 0,
    });
    expect(env.WEB_DIST_DIR).toBeUndefined();
  });

  it('treats a blank WEB_DIST_DIR as unset', () => {
    expect(parseEnv({ ...VALID, WEB_DIST_DIR: '  ' }).WEB_DIST_DIR).toBeUndefined();
  });

  it('parses a comma-separated origin list', () => {
    const env = parseEnv({
      ...VALID,
      CORS_ALLOWED_ORIGINS: 'https://a.example, https://b.example',
    });
    expect(env.CORS_ALLOWED_ORIGINS).toEqual(['https://a.example', 'https://b.example']);
  });

  it('allows only https cross-origin callers in production', () => {
    const production = { ...VALID, NODE_ENV: 'production', APP_URL: 'https://learn.example.com' };
    const problems = (source: Record<string, string>) => {
      try {
        parseEnv(source);
        return '';
      } catch (err) {
        return (err as EnvValidationError).problems.join('\n');
      }
    };
    expect(
      problems({ ...production, CORS_ALLOWED_ORIGINS: 'https://a.example, http://b.example' }),
    ).toMatch(/CORS_ALLOWED_ORIGINS: must list https origins only in production/);
    expect(problems({ ...production, CORS_ALLOWED_ORIGINS: 'https://a.example' })).not.toMatch(
      /CORS_ALLOWED_ORIGINS/,
    );
    // Development keeps http origins (local tools).
    expect(
      parseEnv({ ...VALID, CORS_ALLOWED_ORIGINS: 'http://localhost:3001' }).CORS_ALLOWED_ORIGINS,
    ).toEqual(['http://localhost:3001']);
  });

  it('rejects origins with paths', () => {
    expect(() => parseEnv({ ...VALID, CORS_ALLOWED_ORIGINS: 'https://a.example/app' })).toThrow(
      EnvValidationError,
    );
  });

  it('requires https APP_URL in production', () => {
    expect(() => parseEnv({ ...VALID, NODE_ENV: 'production' })).toThrow(/APP_URL/);
  });

  it('refuses development mode for a public https site, so production checks cannot be skipped', () => {
    const live = { ...VALID, APP_URL: 'https://learn.example.com' };
    // NODE_ENV missing (defaults to development) or copied from .env.example.
    expect(() => parseEnv(live)).toThrow(/NODE_ENV: must be production when APP_URL/);
    expect(() => parseEnv({ ...live, NODE_ENV: 'development' })).toThrow(/NODE_ENV/);
    expect(() => parseEnv({ ...live, NODE_ENV: 'test' })).toThrow(/NODE_ENV/);
    // Machines of developers stay in development mode, with or without https.
    // An invalid APP_URL is reported as such, not as a crash of this check.
    expect(() => parseEnv({ ...VALID, APP_URL: 'not a url' })).toThrow(EnvValidationError);
    for (const appUrl of [
      'http://localhost:5173',
      'https://localhost:5173',
      'https://127.0.0.1',
      'https://lms.localhost',
      'https://lms.test',
      'http://learn.example.com',
    ]) {
      expect(parseEnv({ ...VALID, APP_URL: appUrl }).NODE_ENV, appUrl).toBe('development');
    }
  });

  it('refuses Razorpay test keys in production unless a trial run is switched on', () => {
    const production = {
      ...VALID,
      NODE_ENV: 'production',
      APP_URL: 'https://learn.example.com',
      PAYMENT_GATEWAY: 'razorpay',
      RAZORPAY_KEY_SECRET: 'key-secret',
      RAZORPAY_WEBHOOK_SECRET: 'webhook-secret',
    };
    const problems = (source: Record<string, string>) => {
      try {
        parseEnv(source);
        return '';
      } catch (err) {
        return (err as EnvValidationError).problems.join('\n');
      }
    };
    expect(problems({ ...production, RAZORPAY_KEY_ID: 'rzp_test_AbC123' })).toMatch(
      /RAZORPAY_KEY_ID: is a test-mode key/,
    );
    expect(
      problems({
        ...production,
        RAZORPAY_KEY_ID: 'rzp_test_AbC123',
        RAZORPAY_ALLOW_TEST_KEYS: 'true',
      }),
    ).not.toMatch(/RAZORPAY_KEY_ID/);
    expect(problems({ ...production, RAZORPAY_KEY_ID: 'rzp_live_AbC123' })).not.toMatch(
      /RAZORPAY_KEY_ID/,
    );
    // Development keeps accepting test keys without the flag.
    const development = parseEnv({
      ...production,
      NODE_ENV: 'development',
      APP_URL: 'http://localhost:5173',
      RAZORPAY_KEY_ID: 'rzp_test_AbC123',
    });
    expect(development).toMatchObject({
      RAZORPAY_KEY_ID: 'rzp_test_AbC123',
      RAZORPAY_ALLOW_TEST_KEYS: false,
    });
  });

  it('reads TRUST_PROXY_HOPS, which production must state explicitly', () => {
    expect(parseEnv({ ...VALID, TRUST_PROXY_HOPS: '1' }).TRUST_PROXY_HOPS).toBe(1);
    expect(parseEnv({ ...VALID, TRUST_PROXY_HOPS: ' ' }).TRUST_PROXY_HOPS).toBe(0);
    expect(() => parseEnv({ ...VALID, TRUST_PROXY_HOPS: '9' })).toThrow(/TRUST_PROXY_HOPS/);
    const production = { ...VALID, NODE_ENV: 'production', APP_URL: 'https://learn.example.com' };
    const problems = (source: Record<string, string>) => {
      try {
        parseEnv(source);
        return '';
      } catch (err) {
        return (err as EnvValidationError).problems.join('\n');
      }
    };
    expect(problems(production)).toMatch(/TRUST_PROXY_HOPS: must be set in production/);
    expect(problems({ ...production, TRUST_PROXY_HOPS: '' })).toMatch(/TRUST_PROXY_HOPS/);
    expect(problems({ ...production, TRUST_PROXY_HOPS: '1' })).not.toMatch(/TRUST_PROXY_HOPS/);
    expect(problems({ ...production, TRUST_PROXY_HOPS: '0' })).not.toMatch(/TRUST_PROXY_HOPS/);
  });

  it('rejects non-MySQL database URLs without echoing the value', () => {
    try {
      parseEnv({ ...VALID, DATABASE_URL: 'postgres://user:super-secret-password@host/db' });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(EnvValidationError);
      expect((err as Error).message).toContain('DATABASE_URL');
      expect((err as Error).message).not.toContain('super-secret-password');
    }
  });

  it('reports every missing required variable', () => {
    try {
      parseEnv({});
      expect.unreachable();
    } catch (err) {
      expect((err as EnvValidationError).problems.join('\n')).toMatch(/APP_URL[\s\S]*DATABASE_URL/);
    }
  });

  it('applies Phase 4 defaults outside production', () => {
    const env = parseEnv(VALID);
    expect(env).toMatchObject({
      SESSION_SECRET: DEV_SESSION_SECRET,
      EMAIL_PROVIDER: 'console',
      RATE_LIMIT_ENABLED: true,
      APP_NAME: 'AVP Learning',
    });
    expect(env.COOKIE_DOMAIN).toBeUndefined();
    expect(parseEnv({ ...VALID, RATE_LIMIT_ENABLED: 'false' }).RATE_LIMIT_ENABLED).toBe(false);
  });

  it('defaults to local storage under storage-dev', () => {
    expect(parseEnv(VALID)).toMatchObject({
      STORAGE_DRIVER: 'local',
      STORAGE_LOCAL_DIR: 'storage-dev',
    });
    expect(parseEnv({ ...VALID, STORAGE_LOCAL_DIR: ' /tmp/x ' }).STORAGE_LOCAL_DIR).toBe('/tmp/x');
    expect(() => parseEnv({ ...VALID, STORAGE_DRIVER: 'ftp' })).toThrow(/STORAGE_DRIVER/);
    expect(parseEnv(VALID).RESOURCE_MAX_MB).toBe(50);
    expect(parseEnv({ ...VALID, RESOURCE_MAX_MB: '10' }).RESOURCE_MAX_MB).toBe(10);
    expect(() => parseEnv({ ...VALID, RESOURCE_MAX_MB: '0' })).toThrow(/RESOURCE_MAX_MB/);
  });

  it('requires the object storage settings for STORAGE_DRIVER=s3, without echoing secrets', () => {
    try {
      parseEnv({ ...VALID, STORAGE_DRIVER: 's3', OBJECT_STORAGE_SECRET_KEY: 'very-secret-key' });
      expect.unreachable();
    } catch (err) {
      const problems = (err as EnvValidationError).problems.join('\n');
      expect(problems).toMatch(/OBJECT_STORAGE_ENDPOINT/);
      expect(problems).toMatch(/OBJECT_STORAGE_BUCKET/);
      expect(problems).toMatch(/OBJECT_STORAGE_ACCESS_KEY/);
      expect(problems).not.toMatch(/OBJECT_STORAGE_SECRET_KEY/);
      expect(problems).not.toContain('very-secret-key');
    }
    const env = parseEnv({
      ...VALID,
      STORAGE_DRIVER: 's3',
      OBJECT_STORAGE_ENDPOINT: 'https://0123.r2.cloudflarestorage.com',
      OBJECT_STORAGE_BUCKET: 'lms-files',
      OBJECT_STORAGE_ACCESS_KEY: 'key-id',
      OBJECT_STORAGE_SECRET_KEY: 'secret',
    });
    expect(env).toMatchObject({ STORAGE_DRIVER: 's3', OBJECT_STORAGE_REGION: 'auto' });
    expect(() => parseEnv({ ...VALID, OBJECT_STORAGE_BUCKET: 'Bad_Bucket' })).toThrow(
      /OBJECT_STORAGE_BUCKET/,
    );
  });

  it('rejects a short SESSION_SECRET without echoing it', () => {
    try {
      parseEnv({ ...VALID, SESSION_SECRET: 'short-secret-value' });
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toContain('SESSION_SECRET');
      expect((err as Error).message).not.toContain('short-secret-value');
    }
  });

  it('requires a real secret, real email/storage providers and rate limits in production', () => {
    const production = { ...VALID, NODE_ENV: 'production', APP_URL: 'https://learn.example.com' };
    try {
      parseEnv({ ...production, RATE_LIMIT_ENABLED: 'false' });
      expect.unreachable();
    } catch (err) {
      const problems = (err as EnvValidationError).problems.join('\n');
      expect(problems).toMatch(/SESSION_SECRET/);
      expect(problems).toMatch(/EMAIL_PROVIDER/);
      expect(problems).toMatch(/STORAGE_DRIVER/);
      expect(problems).toMatch(/RATE_LIMIT_ENABLED/);
      expect(problems).toMatch(/VIDEO_PROVIDER/);
      expect(problems).toMatch(/PAYMENT_GATEWAY/);
      expect(problems).toMatch(/WEB_DIST_DIR: must be set in production/);
    }
    expect(() => parseEnv({ ...production, SESSION_SECRET: DEV_SESSION_SECRET })).toThrow(
      /SESSION_SECRET/,
    );
  });

  it('defaults to the mock video provider with nocookie YouTube embeds', () => {
    const env = parseEnv(VALID);
    expect(env.VIDEO_PROVIDER).toBe('mock');
    expect(env.YOUTUBE_EMBED_PRIVACY_MODE).toBe(true);
    expect(env.VIDEO_UPLOAD_URL_TTL_MINUTES).toBe(30);
    expect(env.VIDEO_PLAYBACK_TOKEN_TTL_MINUTES).toBe(120);
  });

  it('requires every Cloudflare Stream credential for VIDEO_PROVIDER=cloudflare', () => {
    try {
      parseEnv({
        ...VALID,
        VIDEO_PROVIDER: 'cloudflare',
        CLOUDFLARE_STREAM_API_TOKEN: 'secret-api-token-value',
      });
      expect.unreachable();
    } catch (err) {
      const problems = (err as EnvValidationError).problems.join('\n');
      expect(problems).toMatch(/CLOUDFLARE_ACCOUNT_ID/);
      expect(problems).toMatch(/CLOUDFLARE_STREAM_SIGNING_KEY_PEM_BASE64/);
      expect(problems).toMatch(/CLOUDFLARE_STREAM_WEBHOOK_SECRET/);
      expect(problems).not.toMatch(/CLOUDFLARE_STREAM_API_TOKEN/);
      expect(problems).not.toContain('secret-api-token-value');
    }
  });

  it('rejects a customer subdomain given as a full host', () => {
    expect(() =>
      parseEnv({
        ...VALID,
        CLOUDFLARE_STREAM_CUSTOMER_CODE: 'customer-abc123.cloudflarestream.com',
      }),
    ).toThrow(/CLOUDFLARE_STREAM_CUSTOMER_CODE/);
  });

  it('defaults to the mock payment gateway', () => {
    expect(parseEnv(VALID).PAYMENT_GATEWAY).toBe('mock');
  });

  it('requires every Razorpay credential for PAYMENT_GATEWAY=razorpay, without echoing them', () => {
    try {
      parseEnv({ ...VALID, PAYMENT_GATEWAY: 'razorpay', RAZORPAY_KEY_SECRET: 'super-key-secret' });
      expect.unreachable();
    } catch (err) {
      const problems = (err as EnvValidationError).problems.join('\n');
      expect(problems).toMatch(/RAZORPAY_KEY_ID/);
      expect(problems).toMatch(/RAZORPAY_WEBHOOK_SECRET/);
      expect(problems).not.toMatch(/RAZORPAY_KEY_SECRET/);
      expect(problems).not.toContain('super-key-secret');
    }
    const env = parseEnv({
      ...VALID,
      PAYMENT_GATEWAY: 'razorpay',
      RAZORPAY_KEY_ID: 'rzp_test_AbC123',
      RAZORPAY_KEY_SECRET: 'key-secret',
      RAZORPAY_WEBHOOK_SECRET: 'webhook-secret',
    });
    expect(env.PAYMENT_GATEWAY).toBe('razorpay');
    expect(() => parseEnv({ ...VALID, RAZORPAY_KEY_ID: 'pk_live_123' })).toThrow(/RAZORPAY_KEY_ID/);
  });

  it('requires the SMTP settings for EMAIL_PROVIDER=smtp, without echoing the password', () => {
    try {
      parseEnv({ ...VALID, EMAIL_PROVIDER: 'smtp', SMTP_PASSWORD: 'mailbox-password' });
      expect.unreachable();
    } catch (err) {
      const problems = (err as EnvValidationError).problems.join('\n');
      expect(problems).toMatch(/SMTP_HOST: is required when EMAIL_PROVIDER=smtp/);
      expect(problems).toMatch(/SMTP_USER/);
      expect(problems).not.toMatch(/SMTP_PASSWORD/);
      expect(problems).not.toContain('mailbox-password');
    }
    const env = parseEnv({
      ...VALID,
      EMAIL_PROVIDER: 'smtp',
      EMAIL_FROM_ADDRESS: 'AVP Learning <no-reply@learn.example.com>',
      SMTP_HOST: 'smtp.hostinger.com',
      SMTP_USER: 'no-reply@learn.example.com',
      SMTP_PASSWORD: 'mailbox-password',
    });
    expect(env).toMatchObject({ EMAIL_PROVIDER: 'smtp', SMTP_PORT: 465 });
    expect(parseEnv({ ...VALID, SMTP_PORT: '587' }).SMTP_PORT).toBe(587);
    expect(() => parseEnv({ ...VALID, SMTP_HOST: 'smtp://smtp.hostinger.com' })).toThrow(
      /SMTP_HOST/,
    );
  });

  it('requires the sender to be the SMTP_USER mailbox, since Hostinger rejects others', () => {
    const smtp = {
      ...VALID,
      EMAIL_PROVIDER: 'smtp',
      SMTP_HOST: 'smtp.hostinger.com',
      SMTP_USER: 'no-reply@learn.example.com',
      SMTP_PASSWORD: 'mailbox-password',
    };
    for (const from of ['AVP Learning <info@learn.example.com>', 'no-reply@localhost']) {
      expect(() => parseEnv({ ...smtp, EMAIL_FROM_ADDRESS: from })).toThrow(/EMAIL_FROM_ADDRESS/);
    }
    for (const from of [
      'AVP Learning <No-Reply@Learn.Example.com>',
      'no-reply@learn.example.com',
      '"AVP <Learning>" <no-reply@learn.example.com> ',
    ]) {
      expect(parseEnv({ ...smtp, EMAIL_FROM_ADDRESS: from }).EMAIL_PROVIDER).toBe('smtp');
    }
    // A plain SMTP user name (not a mailbox) leaves the sender alone.
    expect(parseEnv({ ...smtp, SMTP_USER: 'apikey' }).EMAIL_PROVIDER).toBe('smtp');
  });

  it('refuses a localhost sender address in production', () => {
    const production = { ...VALID, NODE_ENV: 'production', APP_URL: 'https://learn.example.com' };
    const problems = (source: Record<string, string>) => {
      try {
        parseEnv(source);
        return '';
      } catch (err) {
        return (err as EnvValidationError).problems.join('\n');
      }
    };
    expect(problems(production)).toMatch(/EMAIL_FROM_ADDRESS/);
    expect(
      problems({ ...production, EMAIL_FROM_ADDRESS: 'AVP Learning <no-reply@learn.example.com>' }),
    ).not.toMatch(/EMAIL_FROM_ADDRESS/);
  });
});
