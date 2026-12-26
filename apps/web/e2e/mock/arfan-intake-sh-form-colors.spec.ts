import { expect, type Locator, test } from '@playwright/test';

// Intake guide A SH-02.1: a firm gives a form its own colours in Form Settings, sees them in the
// Preview, and the client's form is drawn in them. Mock mode, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const GREEN = 'rgb(20, 83, 45)';
const PINK = 'rgb(157, 23, 77)';
const token = (el: Locator, name: string) =>
  el.evaluate((node, n) => getComputedStyle(node).getPropertyValue(n).trim(), name);

test.describe.configure({ timeout: 180_000 });

test('staff turn on form colors, are told when one is too pale, and see them in the preview', async ({
  page,
}) => {
  await page.goto(app('/intake-forms/builder/0199c0d0-0f00-7000-8000-000000000001/preview'));
  const field = page.getByTestId('form-colors');
  const preview = page.getByTestId('form-preview');
  await expect(field).toContainText("This form uses your firm's brand colors.");
  await expect(preview.getByTestId('form-color-scope')).toHaveCount(0);

  await field.getByRole('switch', { name: 'Use custom form colors' }).click();
  await field.getByRole('textbox', { name: 'Headings and banner', exact: true }).fill('#14532D');
  const accent = field.getByRole('textbox', { name: 'Buttons and accents', exact: true });
  await accent.fill('#FDE68A');
  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(field.getByText('Text would be hard to read. Pick a darker shade.')).toBeVisible();

  await accent.fill('#9D174D');
  await expect(preview.getByRole('heading', { name: 'Personal Tax Intake Form' })).toHaveCSS(
    'color',
    GREEN,
  );
  expect(await token(preview.getByTestId('form-color-scope'), '--color-accent')).toBe('#9d174d');

  await field.getByRole('switch', { name: 'Use custom form colors' }).click();
  await expect(preview.getByTestId('form-color-scope')).toHaveCount(0);
});

test("a client's form is drawn in its own colors, from the start card into the steps", async ({
  page,
}) => {
  await page.goto(portal('/lvp/start/c0104000000000000000000000000002mockshare00'));
  const scope = page.getByTestId('form-color-scope');
  await expect(scope.getByRole('heading', { level: 1 })).toHaveCSS('color', GREEN);
  await expect(page.getByRole('button', { name: 'Start My Form' })).toHaveCSS(
    'background-color',
    PINK,
  );
  // The step number is white on the form's own circle: its accent there could be unreadable.
  const badge = scope.locator('span.font-display').filter({ hasText: /^1$/ }).first();
  await expect(badge).toHaveCSS('background-color', GREEN);
  await expect(badge).toHaveCSS('color', 'rgb(255, 255, 255)');
  await page.getByLabel('First Name *').fill('Casey');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('casey@example.com');
  await page.getByRole('button', { name: 'Start My Form' }).click();
  await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
  // The review's section headings and the upload boxes use the info blue: here the form's own.
  expect(await token(scope, '--color-info')).toBe('#14532d');
  await expect(scope.getByRole('heading', { level: 1 })).toHaveCSS('color', GREEN);
});

test("a form without its own colors keeps the firm's", async ({ page }) => {
  await page.goto(portal('/lvp/start/0199c0d00f0070008000000000000002mockshare00'));
  await expect(page.getByRole('button', { name: 'Start My Form' })).toBeVisible();
  await expect(page.getByTestId('form-color-scope')).toHaveCount(0);
});

// SH-02.3: layout customization is out of scope, so Form Settings offers colors and no layout.
test('Form Settings offers colors and no layout choice', async ({ page }) => {
  await page.goto(app('/intake-forms/builder/0199c0d0-0f00-7000-8000-000000000001'));
  const settings = page.getByTestId('form-settings');
  await expect(settings.getByRole('switch', { name: 'Use custom form colors' })).toBeVisible();
  await expect(settings.getByRole('switch')).toHaveCount(7);
  await expect(settings.getByRole('combobox')).toHaveCount(0);
  await expect(settings.getByText(/layout|font|column/i)).toHaveCount(0);
});
