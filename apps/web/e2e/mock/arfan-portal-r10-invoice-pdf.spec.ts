import { expect, test } from '@playwright/test';

// Client Portal Review 3, R10: Download PDF on one invoice saves the invoice's PDF from the API
// (mock mode: mocks/invoices.ts, client 1's invoices); Print stays, and neither prints.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('R10: Download PDF saves the invoice under its number', async ({ page }) => {
  await page.goto(portal('/lvp/invoices'));
  await page.getByRole('link', { name: 'View INV-2026-0012' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Invoice INV-2026-0012', {
    timeout: 60_000,
  });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF' }).click();
  expect((await download).suggestedFilename()).toBe('INV-2026-0012.pdf');
  await expect(page.getByText('The PDF could not be made just now')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeHidden();
});

test('R03: a legacy invoice without an issuer shows the firm logo and name', async ({ page }) => {
  await page.addInitScript(() => {
    window.sessionStorage.setItem('firmivra-mock:legacy-invoice-issuer', 'active');
  });
  await page.goto(portal('/lvp/invoices'));
  await page.getByRole('link', { name: 'View INV-2026-0012' }).click();
  await expect(page.getByTestId('invoice-issuer-name')).toHaveText('LVP Accounting & Taxes');
  await expect(
    page.getByTestId('invoice-firm-logo').getByRole('img', { name: 'LVP Accounting & Taxes' }),
  ).toBeVisible();
});

test('R10: the invoice page has no sideways scroll at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal('/lvp/invoices'));
  await page.getByRole('link', { name: 'View INV-2026-0012' }).click();
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeVisible({
    timeout: 60_000,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
