import { fileURLToPath } from 'node:url';

// Ports and files of the e2e servers (playwright.config.ts); different from the dev servers so
// both can run at the same time.
export const E2E_API_PORT = 3100;
export const E2E_WEB_PORT = 5180;

/** The e2e API's log; the dev email provider writes every email (with its links) into it. */
export const E2E_API_LOG = fileURLToPath(new URL('./.output/api.log', import.meta.url));

/** Created by apps/api/prisma/e2e-server.ts on every run. */
export const E2E_ADMIN = {
  email: 'e2e-admin@example.com',
  name: 'E2E Admin',
  password: 'e2e admin correct horse',
};
