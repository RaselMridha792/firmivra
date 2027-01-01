import { expect, type Page, test } from '@playwright/test';

// Invoices Review 3 R16 and R17, edge cases of Create Invoice and the overview: a discount that
// is not an amount is refused, never dropped; another client's files never stay on the invoice;
// files and payments that could not be loaded say so. Mock mode, as the firm's Owner.
// Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 180_000 });

/** Makes the named mock calls fail (lib/mock.ts `failable`) until cleared. */
const failing = (page: Page, calls: string) =>
  page.addInitScript((value) => {
    if (sessionStorage.getItem('fv-mock-fail') === null) {
      sessionStorage.setItem('fv-mock-fail', value);
    }
  }, calls);
const recover = (page: Page) => page.evaluate(() => sessionStorage.setItem('fv-mock-fail', ''));

async function newInvoice(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/invoices/new'));
  await expect(page.getByTestId('page-title')).toHaveText('Create Invoice', { timeout: 60_000 });
  await page.getByLabel('Client *').selectOption({ label: 'Jamie Sample' });
  await page.getByLabel('Description 1 *').fill('Fake advice');
  await page.getByLabel('Rate 1 *').fill('100');
}

// A fixed day: the mock's records are dated back from today, so early in a year or a month "This
// Year" and "This Month" would leave them out.
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date('2026-12-15T12:00:00-05:00')));

test('a discount that is not an amount is refused, never saved as no discount', async ({
  page,
}) => {
  await newInvoice(page);
  await page.getByLabel('Discount ($)').fill('15.555');
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(page.getByText('Enter a discount like 25.00')).toBeVisible();
  await expect(page).toHaveURL(/\/invoices\/new/);

  await page.getByLabel('Discount', { exact: true }).selectOption('PERCENT');
  for (const typed of ['ten', '-5', '101']) {
    await page.getByLabel('Discount (%)').fill(typed);
    await page.getByRole('button', { name: 'Save Draft' }).click();
    await expect(page.getByText('Enter a percentage from 0 to 100')).toBeVisible();
  }
  await expect(page).toHaveURL(/\/invoices\/new/);

  await page.getByLabel('Discount (%)').fill('10%');
  await expect(page.getByTestId('invoice-total')).toHaveText('$90.00');
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]+$/);
});

test('choosing another client leaves the first client’s files off the invoice', async ({
  page,
}) => {
  await newInvoice(page);
  const files = page.getByTestId('invoice-attachments');
  const first = files.getByRole('checkbox').and(page.locator(':enabled')).first();
  await first.check();
  await page.getByLabel('Client *').selectOption({ label: 'Acme Widgets LLC (fake)' });
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]+$/, { timeout: 30_000 });
  await expect(page.getByTestId('invoice-attachments')).toHaveCount(0);
});

test('files that could not be loaded say so, not that the client has none', async ({ page }) => {
  await failing(page, 'documents.list');
  await newInvoice(page);
  const files = page.getByTestId('invoice-attachments');
  await expect(files.getByRole('alert')).toContainText('could not be loaded', { timeout: 30_000 });
  await expect(files).not.toContainText('No files shared with this client yet');
  await recover(page);
  await files.getByRole('button', { name: 'Try again' }).click();
  await expect(files.getByRole('checkbox').first()).toBeVisible();
});

test('Invoice Activity says when payments could not be loaded, never a paid $0', async ({
  page,
}) => {
  await failing(page, 'invoices.paymentMethods');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  const activity = page.getByTestId('invoice-activity');
  await expect(activity).toBeVisible({ timeout: 60_000 });
  await expect(activity.getByRole('alert')).toContainText('Payments could not be loaded', {
    timeout: 30_000,
  });
  await expect(activity.locator('[title*=" Paid: "]')).toHaveCount(0);
  await recover(page);
  await activity.getByRole('button', { name: 'Try again' }).click();
  await expect(activity.getByRole('alert')).toHaveCount(0);
  await expect(activity.locator('[title*=" Paid: "]').first()).toBeAttached();
});
