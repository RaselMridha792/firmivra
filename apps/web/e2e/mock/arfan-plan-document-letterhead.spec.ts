import { expect, type Page, test } from '@playwright/test';

// Business Advisory Review 3 BP-08, in mock mode: the business's logo uploaded once and
// shown on the cover, on every page or on the pages chosen; the header, the footer and the page
// numbers.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const url = `http://app.localhost:${port}/business-advisory/plans/0199c0f1-a400-7000-8000-000000000002/document`;
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
async function open(page: Page) {
  await page.goto(url);
  await expect(page.getByTestId('plan-document')).toBeVisible({ timeout: 60_000 });
}
async function addSection(page: Page, title: string) {
  await page.getByRole('button', { name: 'Add section' }).click();
  await page
    .getByRole('textbox', { name: /^Title of section/ })
    .last()
    .fill(title);
}

test('BP-08: one logo on the cover, all or selected pages, with header, footer and numbers', async ({
  page,
}) => {
  await open(page);
  for (const title of ['One', 'Two', 'Three']) await addSection(page, title);
  for (const title of ['Two', 'Three'])
    await page.getByRole('checkbox', { name: `${title} starts a new page` }).check();
  const sheets = page.getByTestId('doc-sheet');
  await expect(sheets).toHaveCount(3);

  const panel = page.getByTestId('letterhead-panel');
  const chooser = page.waitForEvent('filechooser');
  await panel.getByRole('button', { name: 'Upload the business logo' }).click();
  await (await chooser).setFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PIXEL });
  const logos = page.getByTestId('page-logo');
  await expect(logos).toHaveCount(3);
  await panel.getByLabel('Show the logo on').selectOption('cover');
  await expect(logos).toHaveCount(1);
  await expect(sheets.first().getByTestId('page-logo')).toBeVisible();
  await panel.getByLabel('Show the logo on').selectOption('selected');
  await panel.getByLabel('Pages', { exact: true }).fill('2-3');
  await expect(logos).toHaveCount(2);
  await expect(sheets.first().getByTestId('page-logo')).toHaveCount(0);
  await panel.getByLabel('Pages', { exact: true }).fill('two');
  await expect(panel).toContainText('Write page numbers');
  await panel.getByLabel('Pages', { exact: true }).fill('2-3');

  await panel.getByLabel('Header', { exact: true }).fill('Fake Bakery');
  await panel.getByLabel('Footer', { exact: true }).fill('Confidential (fake)');
  await panel.getByLabel('Page numbers').selectOption('of');
  await expect(page.getByTestId('page-number')).toHaveText([
    'Page 1 of 3',
    'Page 2 of 3',
    'Page 3 of 3',
  ]);
  await panel.getByRole('checkbox').check();
  await expect(page.getByTestId('page-header')).toHaveText(['', 'Fake Bakery', 'Fake Bakery']);
  await expect(page.getByTestId('page-footer').first()).toHaveText('');

  // Kept with the document.
  await page.getByRole('button', { name: 'Save now' }).click();
  await expect(page.getByTestId('save-state')).toHaveText(/^Saved /);
  await page.getByRole('link', { name: 'Back to business plans' }).click();
  await expect(page).toHaveURL(/business-advisory\/plans$/);
  await page.goBack();
  await expect(logos).toHaveCount(2);
  await expect(panel.getByLabel('Pages', { exact: true })).toHaveValue('2, 3');
  await expect(page.getByTestId('page-footer').nth(1)).toHaveText('Confidential (fake)');
});
