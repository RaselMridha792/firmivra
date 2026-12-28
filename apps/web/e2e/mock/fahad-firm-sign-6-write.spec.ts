import { expect, test } from '@playwright/test';

// FS-N03/FS-N04: Write makes a real page from formatted text and an image and adds it to the
// request; what is not built (section assignments, version history) is labeled "Coming later"
// instead of shown as controls that do nothing (owner, Dec 20). Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);

test('FS-N03: a written page with bold text and an image is added to the request', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(app('/firm-sign/new'));
  await page.getByLabel('Document name').fill('Synthetic written letter');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/prepare$/);

  await page.getByTestId('write-tool').locator('summary').click();
  await expect(page.getByTestId('write-coming-later')).toHaveText(
    'Coming later: assigning sections to other staff members, and a version history of the page. Today the page is written here by one person and added to this request.',
  );
  // No control pretends to assign sections or keep versions.
  await expect(page.getByRole('button', { name: /assign|version/i })).toHaveCount(0);

  await page.getByLabel('Page title').fill('Synthetic terms');
  const editor = page.getByTestId('write-editor');
  await editor.click();
  await page.getByRole('button', { name: 'Bold' }).click();
  await page.keyboard.type('Synthetic bold heading text');
  await expect(editor.locator('b, strong')).toHaveText('Synthetic bold heading text');
  await page.getByTestId('write-image').setInputFiles({
    name: 'synthetic-logo.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await expect(editor.locator('img')).toHaveCount(1);

  await page.getByTestId('write-add').click();
  await expect(page.getByTestId('write-added')).toBeVisible({ timeout: 15_000 });
  // It is a real file on the request, checked like an upload.
  await expect(page.getByTestId('request-files')).toContainText('Synthetic terms');
});
