import type { Logger } from 'pino';
import type { Env } from '../../config/env.js';
import { ConsoleEmailProvider } from './console-email-provider.js';
import type { EmailProvider } from './email-provider.js';
import { createSmtpTransport, SmtpEmailProvider } from './smtp-email-provider.js';

export type { EmailMessage, EmailProvider, EmailSendResult } from './email-provider.js';

type EmailEnv = Pick<
  Env,
  'EMAIL_PROVIDER' | 'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_USER' | 'SMTP_PASSWORD'
>;

/** Builds the provider selected by EMAIL_PROVIDER (owner decision D4: Hostinger Email via SMTP). */
export function createEmailProvider(env: EmailEnv, logger: Logger): EmailProvider {
  switch (env.EMAIL_PROVIDER) {
    case 'console':
      return new ConsoleEmailProvider(logger);
    case 'smtp': {
      // env.ts requires all of these when EMAIL_PROVIDER=smtp.
      const { SMTP_HOST, SMTP_USER, SMTP_PASSWORD } = env;
      if (!SMTP_HOST || !SMTP_USER || !SMTP_PASSWORD) {
        throw new Error('SMTP_HOST, SMTP_USER and SMTP_PASSWORD are required for smtp');
      }
      return new SmtpEmailProvider(
        createSmtpTransport({
          host: SMTP_HOST,
          port: env.SMTP_PORT,
          user: SMTP_USER,
          password: SMTP_PASSWORD,
        }),
      );
    }
  }
}
