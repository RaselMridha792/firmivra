import { expect, type Page, test } from '@playwright/test';

// Client Portal Review 3, R09: a general tax upload names the client's own return it is for,
// and the file's details show it. Mock mode, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const fakePdf = { name: 'Fake_R09_Statement.pdf', mimeType: 'application/pdf' };

async function openTaxUpload(page: Page) {
  await page.goto(portal('/lvp/documents?upload=1'));
  const dialog = page.getByRole('dialog', { name: 'Upload Documents' });
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  await dialog.getByRole('button', { name: /Upload more tax documents/ }).click();
  return dialog;
}

test('R09: a tax upload keeps the return the client picked', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const dialog = await openTaxUpload(page);
  const picker = dialog.getByLabel('For a tax return (optional)');
  await expect(picker).toHaveValue('');
  await expect(picker.locator('option')).toContainText(['Not for one return', '2025 1040 Return']);
  await picker.selectOption({ label: '2025 1040 Return' });
  await dialog
    .locator('input[type="file"]')
    .setInputFiles({ ...fakePdf, buffer: Buffer.from('%PDF-1.4\n% fake R09 file\n') });
  await dialog.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });

  // Its details name the return.
  await page.getByRole('button', { name: fakePdf.name }).first().click();
  const details = page.getByRole('dialog').filter({ hasText: fakePdf.name });
  await expect(details).toBeVisible();
  await expect(details.getByText('Tax return', { exact: true })).toBeVisible();
  await expect(details.getByText('2025 1040 Return', { exact: true })).toBeVisible();
});

test('R09: a business upload offers no return, and the tax form fits a phone', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await openTaxUpload(page);
  await expect(dialog.getByLabel('For a tax return (optional)')).toBeVisible();
  // No sideways scroll at 390 px.
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wide).toBeLessThanOrEqual(0);
  // Nor inside the pop-up: the file field's own width must not push the form past its edge.
  const cut = await dialog.evaluate((d) => d.scrollWidth - d.clientWidth);
  expect(cut).toBeLessThanOrEqual(0);
  await dialog.getByRole('button', { name: 'Back' }).click();
  const business = dialog.getByRole('button', { name: /Upload more documents for my business/ });
  if (await business.isEnabled()) {
    await business.click();
    await expect(dialog.getByTestId('upload-form')).toBeVisible();
    await expect(dialog.getByLabel('For a tax return (optional)')).toHaveCount(0);
  }
});
