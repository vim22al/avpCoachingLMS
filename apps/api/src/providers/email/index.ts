import type { Logger } from 'pino';
import type { Env } from '../../config/env.js';
import { ConsoleEmailProvider } from './console-email-provider.js';
import type { EmailProvider } from './email-provider.js';

export type { EmailMessage, EmailProvider, EmailSendResult } from './email-provider.js';

// Real providers (Resend / Brevo / SMTP, owner decision D4) are added here.
const FACTORIES: Record<Env['EMAIL_PROVIDER'], (logger: Logger) => EmailProvider> = {
  console: (logger) => new ConsoleEmailProvider(logger),
};

/** Builds the provider selected by EMAIL_PROVIDER. */
export function createEmailProvider(
  env: Pick<Env, 'EMAIL_PROVIDER'>,
  logger: Logger,
): EmailProvider {
  return FACTORIES[env.EMAIL_PROVIDER](logger);
}
