import { expect, test, type Page } from '@playwright/test';

// Client Portal Review 3 R10 (a receipt for each payment, apart from the invoice) and
// client-portal-N1 (a paid invoice says Already paid, offers the receipt and never asks to pay).
// Mock mode, client 1's invoices (mocks/invoices.ts): INV-2026-0081 was paid by card with a tip.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

async function openInvoice(page: Page, number: string) {
  await page.goto(portal('/lvp/invoices'));
  await page.getByLabel('Search').fill(number.slice(-4));
  const past = page.getByRole('table', { name: 'Past invoices' });
  await expect(past).toContainText(number, { timeout: 60_000 });
  // The row itself, not the first link: the list may still show rows from before the search.
  const row = past.getByRole('row').filter({ hasText: number });
  const href = await row.locator('a[href*="/lvp/invoices/"]').first().getAttribute('href');
  await page.goto(portal(href!));
  await expect(page.getByRole('heading', { name: `Invoice ${number}` })).toBeVisible({
    timeout: 60_000,
  });
  return href!;
}

test('a paid invoice says Already paid, has no Pay, and opens its receipt', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openInvoice(page, 'INV-2026-0081');
  const notice = page.getByTestId('already-paid');
  await expect(notice).toContainText('Already paid on');
  await expect(notice).toContainText('Nothing more is due');
  await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0);
  // Each payment has its own receipt.
  const payments = page.getByTestId('invoice-payments');
  await expect(payments).toContainText('Card');
  await expect(
    payments.getByRole('link', { name: /^Receipt for the \$250\.00 payment/ }),
  ).toBeVisible();

  await notice.getByRole('link', { name: 'View Receipt' }).click();
  await expect(page).toHaveURL(/\/lvp\/invoices\/[0-9a-f-]{36}\/receipts\/[0-9a-f-]{36}$/);
  const receipt = page.getByTestId('payment-receipt');
  await expect(receipt.getByRole('heading', { name: 'Payment Receipt' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(receipt).toContainText('INV-2026-0081');
  await expect(receipt).toContainText('Card');
  await expect(receipt).toContainText('$250.00');
  await expect(receipt).toContainText('$37.50');
  await expect(receipt).toContainText('$287.50');
  await expect(receipt).toContainText('Balance due now');
  await expect(receipt.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();

  // Reload keeps the receipt; Back to Invoice returns to the invoice.
  await page.reload();
  await expect(receipt).toContainText('INV-2026-0081', { timeout: 60_000 });
  await page.getByRole('link', { name: 'Back to Invoice' }).click();
  await expect(page.getByTestId('already-paid')).toBeVisible({ timeout: 60_000 });
});

test('a receipt for a payment this invoice does not have says so', async ({ page }) => {
  const href = await openInvoice(page, 'INV-2026-0081');
  await page.goto(portal(`${href}/receipts/00000000-0000-4000-8000-000000000000`));
  await expect(page.getByTestId('receipt-missing')).toContainText('This payment has no receipt', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('payment-receipt')).toHaveCount(0);
});

test('an invoice still due has no Already paid notice', async ({ page }) => {
  await page.goto(portal('/lvp/invoices'));
  const current = page.getByRole('table', { name: 'Current invoices' });
  await expect(current).toContainText('INV-2026-0101', { timeout: 60_000 });
  const href = await current
    .getByRole('row')
    .filter({ hasText: 'INV-2026-0101' })
    .locator('a[href*="/lvp/invoices/"]')
    .first()
    .getAttribute('href');
  await page.goto(portal(href!));
  await expect(page.getByRole('heading', { name: 'Invoice INV-2026-0101' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByTestId('already-paid')).toHaveCount(0);
});

test('the receipt fits a 390 px phone without sideways scroll', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openInvoice(page, 'INV-2026-0081');
  await page.getByTestId('already-paid').getByRole('link', { name: 'View Receipt' }).click();
  await expect(page.getByTestId('payment-receipt')).toContainText('INV-2026-0081', {
    timeout: 60_000,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('receipt-390.png'), fullPage: true });
});
