import { expect, test } from '@playwright/test';

// Client Portal Review 3, R07: Replace file on a request the firm hasn't reviewed names that
// request in the upload form, never "No request", and the new file goes to it. Mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('R07: Replace file names its request and uploads to it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/documents'));
  const row = page.locator('li', { hasText: 'W-2 from your employer' }).filter({
    has: page.getByRole('button', { name: 'Replace file' }),
  });
  await row.getByRole('button', { name: 'Replace file' }).click({ timeout: 60_000 });

  const form = page.getByTestId('upload-form');
  await expect(form.getByTestId('upload-replacing')).toContainText(
    'Replacing your file for: W-2 from your employer',
  );
  await expect(form.getByLabel('Service')).toHaveCount(0);
  await expect(form.getByText('No request')).toHaveCount(0);

  await form.locator('input[type=file]').setInputFiles({
    name: 'W-2_2025_corrected.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 sample'),
  });
  await form.getByRole('button', { name: /Upload/ }).click();
  await expect(page.getByText('W-2_2025_corrected.pdf was uploaded.')).toBeVisible();
});

test('R07: Replace file has no sideways scroll at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal('/lvp/documents'));
  await page.getByRole('button', { name: 'Replace file' }).first().click({ timeout: 60_000 });
  await expect(page.getByTestId('upload-replacing')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

// The lead's Dec 13 review: an open request's own Upload names that request too, so the form
// never falls back to "No request" when the request is not in the upload list.
test("R07: a request's Upload names its request and asks for no service or request", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/documents'));
  await page
    .getByRole('button', { name: 'Upload', exact: true })
    .first()
    .click({ timeout: 60_000 });
  const form = page.getByTestId('upload-form');
  await expect(form.getByTestId('upload-for-request')).toContainText('For your document request:');
  await expect(form.getByLabel('Service')).toHaveCount(0);
  await expect(form.getByText('No request')).toHaveCount(0);
});
