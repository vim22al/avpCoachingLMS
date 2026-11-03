import type { Env } from '../../config/env.js';
import { CloudflareStreamProvider } from './cloudflare-stream-provider.js';
import { MockVideoProvider } from './mock-video-provider.js';
import type { VideoProvider } from './video-provider.js';

export type {
  CreatedUpload,
  ProviderPlayback,
  ProviderVideoState,
  VerifiedVideoWebhook,
  VideoProvider,
} from './video-provider.js';
export { VideoProviderError, WebhookSignatureError } from './video-provider.js';

/** A setting that parseEnv already requires for VIDEO_PROVIDER=cloudflare. */
function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is required when VIDEO_PROVIDER=cloudflare`);
  return value;
}

const FACTORIES: Record<Env['VIDEO_PROVIDER'], (env: Env) => VideoProvider> = {
  mock: (env) => {
    if (env.NODE_ENV === 'production') throw new Error('The mock video provider is dev-only');
    return new MockVideoProvider();
  },
  cloudflare: (env) =>
    new CloudflareStreamProvider({
      accountId: required(env.CLOUDFLARE_ACCOUNT_ID, 'CLOUDFLARE_ACCOUNT_ID'),
      apiToken: required(env.CLOUDFLARE_STREAM_API_TOKEN, 'CLOUDFLARE_STREAM_API_TOKEN'),
      customerCode: required(
        env.CLOUDFLARE_STREAM_CUSTOMER_CODE,
        'CLOUDFLARE_STREAM_CUSTOMER_CODE',
      ),
      signingKeyId: required(
        env.CLOUDFLARE_STREAM_SIGNING_KEY_ID,
        'CLOUDFLARE_STREAM_SIGNING_KEY_ID',
      ),
      signingKeyPemBase64: required(
        env.CLOUDFLARE_STREAM_SIGNING_KEY_PEM_BASE64,
        'CLOUDFLARE_STREAM_SIGNING_KEY_PEM_BASE64',
      ),
      webhookSecret: required(
        env.CLOUDFLARE_STREAM_WEBHOOK_SECRET,
        'CLOUDFLARE_STREAM_WEBHOOK_SECRET',
      ),
    }),
};

/** Builds the provider selected by VIDEO_PROVIDER. */
export function createVideoProvider(env: Env): VideoProvider {
  return FACTORIES[env.VIDEO_PROVIDER](env);
}
