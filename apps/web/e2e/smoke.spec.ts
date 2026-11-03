import { expect, test } from '@playwright/test';

test('home page renders and the API is reachable through the same origin', async ({
  page,
  request,
}) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page).toHaveTitle('AVP Learning');

  const health = await request.get('/api/v1/health');
  expect(health.ok()).toBe(true);
  expect(await health.json()).toEqual({ status: 'ok' });

  const ready = await request.get('/api/v1/health/ready');
  expect(await ready.json()).toEqual({ status: 'ok' });
});

test('layout has no horizontal overflow', async ({ page }) => {
  for (const path of ['/', '/courses', '/admin', '/dashboard']) {
    await page.goto(path);
    await expect(page.locator('#main-content')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(0);
  }
});

test('navigation works on every viewport', async ({ page, isMobile }) => {
  await page.goto('/');

  if (isMobile) {
    await page.getByRole('button', { name: 'Open menu' }).click();
  }
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Courses' })
    .click();

  await expect(page).toHaveURL(/\/courses$/);
  await expect(page.getByRole('heading', { name: 'Courses', exact: true })).toBeVisible();
  await expect(page).toHaveTitle('Courses | AVP Learning');
});
