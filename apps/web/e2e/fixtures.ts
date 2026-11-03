import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { E2E_API_LOG } from './env';

/** A unique name per run and viewport, so tests never trip over each other's data. */
export function uniqueSuffix(projectName: string): string {
  return `${projectName.split('-')[0]}-${Date.now().toString(36)}`;
}

export async function logIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

// eslint-disable-next-line no-control-regex -- strips terminal colour codes
const ANSI = /\x1b\[[0-9;]*m/g;

/**
 * Waits for the dev email provider to log an email to `to` and returns the first link in it
 * that starts with `pathPrefix` (e.g. "/verify-email"). The API runs with pino-pretty, so each
 * log entry starts with "[HH:MM:SS]" and lists the recipient below the message.
 */
export async function emailLink(to: string, pathPrefix: string): Promise<string> {
  const linkPattern = new RegExp(`https?://[^\\s"]+${pathPrefix.replace(/\//g, '\\/')}[^\\s"]*`);
  let link: string | undefined;
  await expect
    .poll(
      () => {
        const log = readFileSync(E2E_API_LOG, 'utf8').replace(ANSI, '');
        const entries = log.split(/\n(?=\[\d{2}:\d{2}:\d{2}(?:\.\d+)?\])/);
        const entry = entries
          .reverse()
          .find((text) => text.includes('[DEV EMAIL') && text.includes(`"${to}"`));
        link = entry?.match(linkPattern)?.[0];
        return link;
      },
      { message: `email to ${to} with a ${pathPrefix} link`, timeout: 15_000 },
    )
    .toBeTruthy();
  if (!link) throw new Error(`No ${pathPrefix} link in the email to ${to}`);
  const url = new URL(link);
  // Relative, so the page stays on the e2e web server whatever APP_URL says.
  return url.pathname + url.search + url.hash;
}
