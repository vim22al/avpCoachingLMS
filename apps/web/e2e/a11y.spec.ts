import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E_ADMIN } from './env';
import { logIn } from './fixtures';

// axe scans (WCAG 2.x A and AA rules) of the key pages, on desktop and mobile.

async function expectNoViolations(page: Page, path: string, heading: RegExp | string) {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const summary = violations.map(
    (v) => `${v.id} (${v.impact ?? 'n/a'}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
  expect(summary, `axe violations on ${path}`).toEqual([]);
}

const PUBLIC_PAGES: [string, RegExp | string][] = [
  ['/', /.+/],
  ['/courses', 'Courses'],
  ['/login', /Log in/i],
  ['/register', /Create/i],
  ['/forgot-password', /password/i],
  ['/contact', /Contact/i],
  ['/verify', /Verify/i],
];

for (const [path, heading] of PUBLIC_PAGES) {
  test(`public page ${path} has no axe violations`, async ({ page }) => {
    await expectNoViolations(page, path, heading);
  });
}

test('admin pages have no axe violations', async ({ page }) => {
  await logIn(page, E2E_ADMIN.email, E2E_ADMIN.password);
  for (const [path, heading] of [
    ['/admin', 'Overview'],
    ['/admin/courses', 'Courses'],
    ['/admin/orders', 'Orders'],
    ['/admin/students', 'Students'],
    ['/admin/reports', 'Reports'],
    ['/admin/settings', 'Settings'],
  ] as const) {
    await expectNoViolations(page, path, heading);
  }
});
