import { expect, test } from '@playwright/test';

// End-to-end auth flow against the real API and the e2e database (lms_e2e), started by the
// webServer entries in playwright.config.ts. Like the rest of the e2e suite it needs MySQL running
// and Playwright browsers installed, so it is not part of `npm test`; run it with
// `npm run test:e2e`. Each run registers a fresh throwaway account (e2e-<timestamp>@example.com)
// per viewport; the e2e API runs with rate limits off.

test('register, log in, reach the dashboard and log out', async ({ page, isMobile }) => {
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  const password = 'e2e correct horse battery';

  await page.goto('/register');
  await page.getByLabel('Full name').fill('E2E Student');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  // A protected page sends us to login and back again afterwards.
  await page.goto('/dashboard/sessions');
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fsessions$/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();

  await expect(page).toHaveURL(/\/dashboard\/sessions$/);
  await expect(page.getByRole('heading', { name: 'Devices & sessions' })).toBeVisible();
  // Unverified users may browse but see the reminder (owner decision D7).
  await expect(page.getByRole('heading', { name: 'Please verify your email' })).toBeVisible();
  await expect(page.getByText('This device').filter({ visible: true }).first()).toBeVisible();

  await page.getByRole('button', { name: 'E2E Student account menu' }).click();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('You have logged out')).toBeVisible();

  // Signed out for real: the dashboard asks for a login again.
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);
  if (!isMobile) {
    await expect(page.getByRole('banner').getByRole('link', { name: 'Log in' })).toBeVisible();
  }
});
