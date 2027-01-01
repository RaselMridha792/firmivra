// Client Portal Review 3 R10: the firm's Preview of an invoice has the firm's logo at the top, as
// the client's copy does. Mock mode, as the firm's Owner. Synthetic data.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test('the invoice preview has the firm logo at the top, and fits at phone width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  await page.getByRole('button', { name: 'Actions for INV-2026-0106' }).click({ timeout: 60_000 });
  await page.getByRole('menuitem', { name: 'Preview Invoice' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invoice preview' });
  const logo = dialog.getByTestId('invoice-preview-logo').getByRole('img');
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAccessibleName(/.+/);
  // Loaded, not a broken image.
  expect(await logo.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  // The logo sits above the invoice's own details.
  const logoBox = await logo.boundingBox();
  const numberBox = await dialog.getByText('INV-2026-0106').first().boundingBox();
  expect(logoBox!.y).toBeLessThan(numberBox!.y);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(logo).toBeVisible();
  const wide = await logo.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return box.right > document.documentElement.clientWidth;
  });
  expect(wide).toBe(false);
});

test('Create Invoice’s preview has the firm logo too', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices/new'));
  await page.getByRole('button', { name: 'Preview Invoice' }).click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog', { name: 'Invoice preview' });
  const logo = dialog.getByTestId('invoice-preview-logo').getByRole('img');
  await expect(logo).toBeVisible();
  expect(await logo.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
});
