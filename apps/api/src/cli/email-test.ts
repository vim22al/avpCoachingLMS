// Sends one test email through the configured provider, to check the SMTP mailbox settings
// (owner decision D4) on a new server. Needs no database. From apps/api:
//   development:  npm run email:test -- you@example.com
//   production:   npm run email:test:dist -- you@example.com   (after `npm run build`)
import { parseEnv } from '../config/env.js';
import { loadEnvFile } from '../config/load-env.js';
import { createLogger } from '../config/logger.js';
import { createEmailProvider } from '../providers/email/index.js';

loadEnvFile();
const env = parseEnv(process.env);
const logger = createLogger(env);
const to = process.argv[2]?.trim() ?? '';

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
  logger.error('Usage: email:test -- <recipient address>');
  process.exitCode = 2;
} else {
  try {
    const provider = createEmailProvider(env, logger);
    const result = await provider.send({
      to,
      from: env.EMAIL_FROM_ADDRESS,
      subject: `${env.APP_NAME}: test email`,
      text: `This test email from ${env.APP_NAME} shows that sending works.`,
      html: `<p>This test email from ${env.APP_NAME} shows that sending works.</p>`,
    });
    logger.info({ provider: provider.name, ...result }, 'test email sent');
    process.exitCode = 0;
  } catch (err) {
    logger.error({ err }, 'test email failed');
    process.exitCode = 1;
  }
}
