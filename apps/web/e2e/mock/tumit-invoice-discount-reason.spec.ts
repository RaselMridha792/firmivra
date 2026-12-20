import { expect, test } from '@playwright/test';

// #67 A: the invoice's client-visible discount reason stays with its amount in the firm preview,
// saved invoice and client portal. Data is synthetic; screenshots are the row's visual evidence.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('a discount reason stays on the invoice and appears in the client portal', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/invoices/new'));
  await page.getByLabel('Client *').selectOption({ index: 1 });
  await page.getByLabel('Description 1 *').fill('Tax return preparation (fake)');
  await page.getByLabel('Rate 1 *').fill('500');
  await page.getByLabel('Discount ($)').fill('25');
  const reason = page.getByLabel('Discount Reason');
  await expect(reason).toBeVisible();
  await expect(reason).toHaveAttribute('maxlength', '200');
  await reason.fill('x'.repeat(201));
  await expect(reason).toHaveValue('x'.repeat(200));
  await reason.fill('Fake early-payment courtesy');
  await page.screenshot({
    path: 'e2e/mock/tumit-screenshots/invoices/invoice-discount-reason-firm.png',
    fullPage: true,
  });

  await page.getByRole('button', { name: 'Preview Invoice' }).click();
  const preview = page.getByRole('dialog', { name: 'Invoice preview' });
  await expect(preview).toContainText('Discount reason');
  await expect(preview).toContainText('Fake early-payment courtesy');
  await page.screenshot({
    path: 'e2e/mock/tumit-screenshots/invoices/invoice-discount-reason-preview.png',
    fullPage: true,
  });
  await preview.getByRole('button', { name: /close/i }).click();

  await page.getByRole('button', { name: 'Save Draft' }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]+$/);
  await expect(page.locator('main')).toContainText('Fake early-payment courtesy');
  // The mock server is process-local; use its seeded record for the real reload persistence check.
  const sampleId = '0199b6e1-0000-7000-8000-000000000001';
  await page.goto(app(`/invoices/${sampleId}`));
  await expect(page.locator('main')).toContainText('Fake early-payment courtesy');
  const firmReason = page.getByTestId('discount-reason');
  await expect(firmReason).toContainText('Fake early-payment courtesy');
  await expect(
    firmReason.locator('xpath=..').locator('xpath=preceding-sibling::div[1]'),
  ).toContainText('Discount');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: 'e2e/mock/tumit-screenshots/invoices/invoice-discount-reason-firm-390.png',
    fullPage: true,
  });
  await page.reload();
  await expect(page.locator('main')).toContainText('Fake early-payment courtesy');

  // A seeded OPEN invoice lets the portal's separate mock client exercise its own persisted view.
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(portal(`/lvp/invoices/${sampleId}`));
  await expect(page.locator('main')).toContainText('Fake early-payment courtesy');
  const portalReason = page.getByTestId('discount-reason');
  await expect(portalReason).toContainText('Fake early-payment courtesy');
  await expect(
    portalReason.locator('xpath=..').locator('xpath=preceding-sibling::div[1]'),
  ).toContainText('Discount');
  await page.screenshot({
    path: 'e2e/mock/tumit-screenshots/invoices/invoice-discount-reason-portal.png',
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: 'e2e/mock/tumit-screenshots/invoices/invoice-discount-reason-portal-390.png',
    fullPage: true,
  });
});
