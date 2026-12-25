// Invoices Review 3 R03: both of Create Invoice's selectors offer the firm's packages and plans
// from Services & Pricing, for any client, beside the services: the header's Service select and
// each line's. Choosing one fills the line with its name and price, and the saved line keeps the
// package reference. The category filter and custom items work as before. Mock mode, as the
// firm's Owner. Synthetic data only.
import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

const PACKAGE = 'Small Business Tax Bundle';
const OPTION = `${PACKAGE} (package) · $499.00`;

async function start(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/invoices/new'));
  // Jamie Sample (fake) is not assigned the package: it is offered all the same.
  await page.getByLabel('Client *').selectOption({ label: 'Jamie Sample' }, { timeout: 60_000 });
  await page.getByLabel('Payment Terms').selectOption('net_30');
}

test('a line offers packages; the filled line keeps the package after saving', async ({ page }) => {
  await start(page);
  const line = page.getByTestId('invoice-line').first();
  const item = line.getByLabel('Service 1', { exact: true });
  await expect(item.locator('option', { hasText: OPTION })).toHaveCount(1);
  // Services are still offered, and a custom item is still the default.
  await expect(item).toHaveValue('');
  await expect(item.locator('option').first()).toHaveText('Custom item');
  expect(await item.locator('option').count()).toBeGreaterThan(2);

  await item.selectOption({ label: OPTION });
  await expect(line.getByLabel('Description 1 *')).toHaveValue(new RegExp(`^${PACKAGE}`));
  await expect(line.getByLabel('Rate 1 *')).toHaveValue('499.00');

  // The category filter keeps a chosen package, and narrows what a new line offers.
  const category = page.getByLabel('Service category');
  const names = await category.locator('option').allTextContents();
  expect(names.length).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Add Line Item' }).click();
  const second = page.getByTestId('invoice-line').nth(1);
  let withPackage = 0;
  for (const name of names.slice(1)) {
    await category.selectOption({ label: name });
    withPackage += await second
      .getByLabel('Service 2', { exact: true })
      .locator('option', { hasText: OPTION })
      .count();
    await expect(item).toHaveValue(/^package:/);
  }
  // The package is in one category only.
  expect(withPackage).toBe(1);
  await category.selectOption('');

  // A custom item beside it.
  await second.getByLabel('Description 2 *').fill('Custom filing fee (fake)');
  await second.getByLabel('Rate 2 *').fill('25');

  await page.getByRole('button', { name: 'Save Draft' }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]+$/);
  const detail = page.getByTestId('invoice-detail');
  await expect(detail).toContainText('$524.00');
  const reference = detail.getByTestId('line-package').filter({ visible: true });
  await expect(reference).toHaveCount(1);
  await expect(reference).toContainText(`Package: ${PACKAGE}`);
  await expect(reference.getByRole('link', { name: PACKAGE })).toHaveAttribute(
    'href',
    /\/services-pricing\/packages\/[0-9a-f-]+$/,
  );

  // Editing the draft: the line still names its package; the custom line is still custom.
  await detail.getByRole('link', { name: 'Edit' }).click();
  await expect(page.getByLabel('Service 1', { exact: true })).toHaveValue(/^package:/, {
    timeout: 60_000,
  });
  await expect(page.getByLabel('Service 2', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Rate 1 *')).toHaveValue('499.00');

  // 390 px: the reference stays readable on the invoice page.
  await page.goBack();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByTestId('invoice-detail').getByTestId('line-package').filter({ visible: true }),
  ).toContainText(`Package: ${PACKAGE}`);
});

test('the header Service select offers packages too and fills line 1', async ({ page }) => {
  await start(page);
  const header = page.getByLabel('Service', { exact: true });
  await expect(header.locator('option', { hasText: OPTION })).toHaveCount(1);
  await header.selectOption({ label: OPTION });
  await expect(page.getByTestId('service-package-hint')).toContainText(
    'line 1 is filled with its name and price',
  );
  await expect(page.getByLabel('Description 1 *')).toHaveValue(new RegExp(`^${PACKAGE}`));
  await expect(page.getByLabel('Rate 1 *')).toHaveValue('499.00');
  await expect(page.getByLabel('Service 1', { exact: true })).toHaveValue(/^package:/);

  // Back to a custom item: the line stops naming the package.
  await page.getByLabel('Service 1', { exact: true }).selectOption('');
  await page.getByLabel('Description 1 *').fill('Custom consult (fake)');
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]+$/);
  await expect(page.getByTestId('invoice-detail')).toContainText('Custom consult (fake)');
  await expect(page.getByTestId('line-package')).toHaveCount(0);
});
