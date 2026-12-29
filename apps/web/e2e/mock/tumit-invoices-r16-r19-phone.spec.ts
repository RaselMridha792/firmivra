import { expect, type Page, test } from '@playwright/test';

// Invoices Review 3 R16 to R19 on a phone (390 px): Invoice Defaults, the overview's cards and
// charts, Record Payment's refusals, the Client Statement and All Payments, and leaving Create
// Invoice with unsaved work. Each fits the screen's width and its controls work there. Mock mode,
// as the firm's Owner. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const SHOTS = process.env['INVOICE_SHOTS'];

test.describe.configure({ timeout: 180_000 });
test.use({ viewport: { width: 390, height: 844 } });

/** Nothing makes the page itself scroll sideways (a wide table scrolls in its own box). */
async function fits(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-${name}.png`, fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
}

test('R16: Invoice Defaults and a new invoice’s note', async ({ page }) => {
  await page.goto(app('/settings/payments'));
  await page.getByLabel('Invoice number prefix').fill('LVP-', { timeout: 60_000 });
  await page.getByLabel('Default memo').fill('Thank you for your business (fake memo).');
  await expect(page.getByText(/^New invoice numbers look like LVP-/)).toBeVisible();
  await fits(page, 'r16-defaults');
  await page.goto(app('/invoices/new'));
  await expect(page.getByLabel('Notes to Client')).toBeVisible({ timeout: 60_000 });
  await fits(page, 'r16-create');
});

test('R17: the cards and the charts', async ({ page }) => {
  await page.goto(app('/invoices'));
  await expect(page.getByTestId('invoice-kpis')).toContainText('Paid This Month', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('methods-range')).toBeVisible();
  await expect(page.getByTestId('invoice-activity')).toBeVisible();
  await fits(page, 'r17-overview');
});

test('R18: Record Payment, the Client Statement and All Payments', async ({ page }) => {
  await page.goto(app('/invoices/0199b6e1-0000-7000-8000-000000000001'));
  await page
    .getByTestId('invoice-detail')
    .getByRole('link', { name: 'Record Payment' })
    .click({ timeout: 60_000 });
  await page.getByLabel('Amount Received ($) *').fill('0', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Record Payment' }).click();
  await expect(page.getByText('Record at least $0.01')).toBeVisible();
  await fits(page, 'r18-record');

  await page.goto(app('/invoices/statement'));
  await page
    .getByLabel('Client', { exact: true })
    .selectOption({ label: 'Jamie Sample' }, { timeout: 60_000 });
  await page.getByLabel('From', { exact: true }).fill('2020-01-01');
  await expect(page.getByTestId('statement-totals')).toBeVisible({ timeout: 60_000 });
  await fits(page, 'r18-statement');

  await page.goto(app('/invoices/payments'));
  await expect(page.getByTestId('received')).not.toContainText('—', { timeout: 60_000 });
  await fits(page, 'r18-payments');
});

test('R19: unsaved work asks first, and Cancel returns to the searched list', async ({ page }) => {
  await page.goto(app('/invoices?q=Jamie'));
  await expect(page.getByLabel('Search invoices')).toHaveValue('Jamie', { timeout: 60_000 });
  await page.getByRole('link', { name: 'Create Invoice' }).first().click();
  await page.getByLabel('Description 1 *').fill('Unsaved line (fake)', { timeout: 60_000 });
  await page.getByRole('link', { name: 'Cancel' }).click();
  const ask = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(ask).toBeVisible();
  await fits(page, 'r19-leave');
  await ask.getByRole('button', { name: 'Leave without saving' }).click();
  await expect(page).toHaveURL(/\/invoices\?q=Jamie$/, { timeout: 60_000 });
  await expect(page.getByLabel('Search invoices')).toHaveValue('Jamie');
  await fits(page, 'r19-list');
});
