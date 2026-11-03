import { expect, test, type Page } from '@playwright/test';
import { E2E_ADMIN } from './env';
import { emailLink, logIn, uniqueSuffix } from './fixtures';

// The main scenario of docs/TESTING.md §3, on desktop and mobile: an admin builds and publishes a
// paid course with a (mock) video, a new student verifies their email, buys it with the mock
// gateway, watches the lesson and resumes where they stopped, and the admin sees the order.

async function createPublishedCourse(page: Page, title: string, videoTitle: string) {
  await logIn(page, E2E_ADMIN.email, E2E_ADMIN.password);

  // The video first, so the lesson can pick it. The mock provider marks it ready at once.
  await page.goto('/admin/videos');
  await page.getByRole('button', { name: 'Upload video' }).first().click();
  const upload = page.getByRole('dialog', { name: 'Upload a video' });
  await upload.getByLabel(/Video file/).setInputFiles({
    name: 'intro.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.alloc(4096),
  });
  await upload.getByLabel(/Title/).fill(videoTitle);
  await upload.getByRole('button', { name: 'Start upload' }).click();
  await expect(upload.getByText(/Development mode: no file is uploaded/)).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto('/admin/courses');
  await page.getByRole('button', { name: 'New course' }).first().click();
  const create = page.getByRole('dialog', { name: 'New course' });
  await create.getByLabel(/Title/).fill(title);
  await create.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/admin\/courses\/[^/]+$/);
  const courseUrl = page.url();

  await page.getByLabel('Short description').fill('A short course built by the e2e tests.');
  await page.getByLabel(/^Price/).fill('499');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Course saved')).toBeVisible();
  const slug = await page.getByLabel(/URL slug/).inputValue();

  await page.goto(`${courseUrl}/curriculum`);
  await page.getByLabel('New section title').fill('Getting started');
  await page.getByRole('button', { name: 'Add section' }).click();
  const addLesson = page.getByRole('form', { name: 'Add a lesson to Getting started' });
  await addLesson.getByLabel('New lesson title').fill('Welcome');
  await addLesson.getByLabel('Type').selectOption('VIDEO');
  await addLesson.getByRole('button', { name: 'Add lesson' }).click();

  await page.getByRole('button', { name: 'Edit lesson “Welcome”' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit lesson' });
  await edit.getByRole('button', { name: 'Choose a video' }).click();
  await edit.getByRole('button', { name: `Choose video “${videoTitle}”` }).click();
  await edit.getByRole('checkbox', { name: /Published/ }).check();
  await edit.getByRole('button', { name: 'Save lesson' }).click();
  await expect(edit).toBeHidden();

  await page.goto(courseUrl);
  await page.getByRole('button', { name: 'Publish' }).first().click();
  const confirm = page.getByRole('alertdialog', { name: 'Publish this course?' });
  await confirm.getByRole('button', { name: 'Publish' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByText('Published').first()).toBeVisible();

  return slug;
}

test('admin publishes a course, a student buys it, watches and resumes', async ({
  browser,
  page,
}, testInfo) => {
  const suffix = uniqueSuffix(testInfo.project.name);
  const title = `E2E Course ${suffix}`;
  const slug = await createPublishedCourse(page, title, `E2E video ${suffix}`);

  // ── Student ──
  // A second browser context: the student's own cookies, same viewport as the project.
  const { baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } =
    testInfo.project.use;
  const student = await browser.newContext({
    baseURL,
    viewport,
    userAgent,
    deviceScaleFactor,
    isMobile,
    hasTouch,
  });
  const learner = await student.newPage();
  const email = `e2e-student-${suffix}@example.com`;
  const password = 'e2e student correct horse';

  await learner.goto('/register');
  await learner.getByLabel('Full name').fill('E2E Student');
  await learner.getByLabel('Email').fill(email);
  await learner.getByLabel(/^Password/).fill(password);
  await learner.getByRole('button', { name: 'Create account' }).click();
  await expect(learner.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  await learner.goto(await emailLink(email, '/verify-email'));
  await expect(learner.getByRole('heading', { name: 'Email verified' })).toBeVisible();

  await logIn(learner, email, password);
  await learner.goto(`/courses/${slug}`);
  await expect(learner.getByRole('heading', { name: title, level: 1 })).toBeVisible();
  await learner.getByRole('link', { name: 'Buy now for ₹499' }).first().click();

  await expect(learner).toHaveURL(new RegExp(`/checkout/${slug}$`));
  await learner.getByRole('button', { name: 'Pay ₹499' }).click();
  const payment = learner.getByRole('dialog', { name: 'Development payment' });
  await payment.getByRole('button', { name: 'Pay ₹499' }).click();
  await expect(learner.getByRole('heading', { name: 'Payment successful' })).toBeVisible({
    timeout: 15_000,
  });

  await learner.goto('/dashboard/courses');
  await expect(learner.getByText(title).filter({ visible: true }).first()).toBeVisible();

  await learner.goto(`/courses/${slug}`);
  await learner
    .getByRole('link', { name: /Start learning|Continue learning/ })
    .first()
    .click();
  await expect(learner).toHaveURL(/\/learn\/[^/]+\/lessons\/[^/]+$/);
  await expect(learner.getByText('Development player — no real video')).toBeVisible();

  // Watch a few seconds (the server ignores reports less than 5 s apart); pausing reports the
  // position, a reload resumes from it.
  await learner.getByRole('button', { name: 'Play' }).click();
  await expect(learner.getByText(/Position 0:0[7-9]/)).toBeVisible({ timeout: 15_000 });
  const report = learner.waitForResponse(
    (response) => /\/progress$/.test(response.url()) && response.request().method() !== 'GET',
  );
  await learner.getByRole('button', { name: 'Pause' }).click();
  expect((await report).ok()).toBe(true);
  await learner.reload();
  await expect(learner.getByText('Development player — no real video')).toBeVisible();
  await expect(learner.getByText(/Position 0:0[4-9]|Position 0:[1-5]\d/)).toBeVisible();
  await student.close();

  // ── Admin sees the paid order ──
  await page.goto('/admin/orders');
  // Mobile shows cards instead of the table: match whichever is on screen.
  await expect(page.getByText(email).filter({ visible: true }).first()).toBeVisible();
});
