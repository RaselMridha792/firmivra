import { expect, test, type Page } from '@playwright/test';

// Invoices Review 3 R09: a paid invoice in the portal offers "Download Receipt" for a recorded
// payment, apart from the invoice's Download PDF and the browser's print. Mock mode, client 1's
// invoices (mocks/invoices.ts): INV-2026-0081 was paid by card with a tip. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

async function openPaidInvoice(page: Page) {
  await page.goto(portal('/lvp/invoices'));
  await page.getByLabel('Search').fill('0081');
  const past = page.getByRole('table', { name: 'Past invoices' });
  await expect(past).toContainText('INV-2026-0081', { timeout: 60_000 });
  // The row of that invoice (the search may still be narrowing the table).
  const href = await past
    .getByRole('row')
    .filter({ hasText: 'INV-2026-0081' })
    .locator('a[href*="/lvp/invoices/"]')
    .first()
    .getAttribute('href');
  await page.goto(portal(href!));
  await expect(page.getByRole('heading', { name: 'Invoice INV-2026-0081' })).toBeVisible({
    timeout: 60_000,
  });
  return href!;
}

const receiptFile = /^Receipt-INV-2026-0081-[0-9A-F]{8}\.pdf$/;

test('the paid invoice downloads its receipt apart from the invoice PDF', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openPaidInvoice(page);
  const notice = page.getByTestId('already-paid');
  await expect(notice.getByRole('link', { name: 'View Receipt' })).toBeVisible();
  const fromNotice = page.waitForEvent('download');
  await notice.getByRole('button', { name: 'Download Receipt' }).click();
  expect((await fromNotice).suggestedFilename()).toMatch(receiptFile);

  // Each payment row has its own Download Receipt next to its Receipt link.
  const payments = page.getByTestId('invoice-payments');
  const fromRow = page.waitForEvent('download');
  await payments
    .getByRole('button', { name: /^Download Receipt for the \$250\.00 payment/ })
    .click();
  expect((await fromRow).suggestedFilename()).toMatch(receiptFile);

  // The invoice's own PDF is still the invoice, under its number.
  const invoicePdf = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF' }).click();
  expect((await invoicePdf).suggestedFilename()).toBe('INV-2026-0081.pdf');
  await expect(page.getByTestId('receipt-download-error')).toHaveCount(0);
});

test('the receipt page downloads the receipt and still prints', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openPaidInvoice(page);
  await page.getByTestId('already-paid').getByRole('link', { name: 'View Receipt' }).click();
  const receipt = page.getByTestId('payment-receipt');
  await expect(receipt.getByRole('heading', { name: 'Payment Receipt' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(receipt.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
  const download = page.waitForEvent('download');
  await receipt.getByRole('button', { name: 'Download Receipt' }).click();
  expect((await download).suggestedFilename()).toMatch(receiptFile);
});

test('a payment with no receipt offers no download', async ({ page }) => {
  const href = await openPaidInvoice(page);
  await page.goto(portal(`${href}/receipts/00000000-0000-4000-8000-000000000000`));
  await expect(page.getByTestId('receipt-missing')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Download Receipt' })).toHaveCount(0);
});

test('Download Receipt fits a 390 px phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPaidInvoice(page);
  await expect(
    page.getByTestId('already-paid').getByRole('button', { name: 'Download Receipt' }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByTestId('already-paid').getByRole('link', { name: 'View Receipt' }).click();
  await expect(
    page.getByTestId('payment-receipt').getByRole('button', { name: 'Download Receipt' }),
  ).toBeVisible({ timeout: 60_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
