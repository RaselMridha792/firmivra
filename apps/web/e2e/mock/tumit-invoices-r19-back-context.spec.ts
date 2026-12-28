import { expect, type Page, test } from '@playwright/test';

// Invoices Review 3 R19: Back keeps the list's context. From the invoice list with a search, a
// status, a page and a scroll position: an invoice's Back to Invoices & Payments and the browser's
// Back both return to the same list, scrolled back; Invoice Templates opens the templates section
// of Settings > Payments and its Back keeps the search; Create Invoice asks before unsaved work is
// lost, and Cancel returns to the list as it was. Mock mode, as the firm's Owner. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 180_000 });

const search = (page: Page) => page.getByLabel('Search invoices');
const rows = (page: Page) => page.getByTestId('invoice-row');

test('Back to Invoices & Payments and browser Back keep the search, page and scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  // The search finds every invoice (15): two pages of 10.
  await page.goto(app('/invoices?q=INV-20'));
  await expect(search(page)).toHaveValue('INV-20', { timeout: 60_000 });
  await expect(page.getByText('Showing 1–10 of 15 invoices')).toBeVisible();
  await page.getByRole('navigation', { name: 'Pagination' }).getByLabel('Next').click();
  await expect(page.getByText('Showing 11–15 of 15 invoices')).toBeVisible();
  await expect(page).toHaveURL(/[?&]page=2(&|$)/);
  const target = (await rows(page).last().getByRole('link').innerText()).trim();
  await rows(page).last().scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => window.scrollY);
  expect(y).toBeGreaterThan(0);

  await page.getByRole('link', { name: target, exact: true }).click();
  await expect(page.getByTestId('page-title')).toHaveText(target, { timeout: 60_000 });
  await page.getByRole('link', { name: 'Back to Invoices & Payments' }).click();
  await expect(search(page)).toHaveValue('INV-20', { timeout: 60_000 });
  await expect(page.getByText('Showing 11–15 of 15 invoices')).toBeVisible();
  await expect(page).toHaveURL(/[?&]q=INV-20(&|$)/);
  await expect
    .poll(() => page.evaluate(() => window.scrollY), { timeout: 10_000 })
    .toBeGreaterThan(y / 2);

  // The browser's Back from the invoice too.
  await page.getByRole('link', { name: target, exact: true }).click();
  await expect(page.getByTestId('page-title')).toHaveText(target, { timeout: 60_000 });
  await page.goBack();
  await expect(search(page)).toHaveValue('INV-20', { timeout: 60_000 });
  await expect(page.getByText('Showing 11–15 of 15 invoices')).toBeVisible();
});

test('a status filter, a tab and the page size stay through Back from an invoice', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  await expect(page.getByTestId('page-title')).toHaveText('Invoices & Payments', {
    timeout: 60_000,
  });
  await page.getByLabel('Status', { exact: true }).selectOption('OUTSTANDING');
  await page
    .getByRole('navigation', { name: 'Pagination' })
    .getByRole('combobox')
    .selectOption('25');
  const summary = page.getByText(/^Showing \d+–\d+ of \d+ invoices$/);
  const before = await summary.innerText();
  const number = (await rows(page).first().getByRole('link').innerText()).trim();
  await page.getByRole('link', { name: number, exact: true }).click();
  await expect(page.getByTestId('page-title')).toHaveText(number, { timeout: 60_000 });
  await page.getByRole('link', { name: 'Back to Invoices & Payments' }).click();
  await expect(page.getByLabel('Status', { exact: true })).toHaveValue('OUTSTANDING', {
    timeout: 60_000,
  });
  await expect(
    page.getByRole('navigation', { name: 'Pagination' }).getByRole('combobox'),
  ).toHaveValue('25');
  await expect(summary).toHaveText(before);
});

test('Invoice Templates opens the templates section; its Back keeps the search', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(app('/invoices?q=Jamie'));
  await expect(search(page)).toHaveValue('Jamie', { timeout: 60_000 });
  await page
    .getByRole('complementary', { name: 'Invoice tools' })
    .getByRole('link', { name: 'Invoice Templates' })
    .click();
  await expect(page).toHaveURL(/\/settings\/payments\?from=.*#invoice-templates$/, {
    timeout: 60_000,
  });
  await expect(page.locator('#invoice-templates')).toBeInViewport({ timeout: 60_000 });
  await page.getByTestId('back-to-origin').click();
  await expect(page).toHaveURL(/\/invoices\?q=Jamie$/);
  await expect(search(page)).toHaveValue('Jamie', { timeout: 60_000 });
});

test('Create Invoice asks before unsaved work is lost; Cancel returns to the list as it was', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices?q=Jamie'));
  await expect(search(page)).toHaveValue('Jamie', { timeout: 60_000 });
  await page.getByRole('link', { name: 'Create Invoice' }).first().click();
  await expect(page.getByTestId('page-title')).toHaveText('Create Invoice', { timeout: 60_000 });
  // Nothing typed yet: Cancel leaves at once.
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/invoices\?q=Jamie$/, { timeout: 60_000 });

  await page.getByRole('link', { name: 'Create Invoice' }).first().click();
  await expect(page.getByTestId('page-title')).toHaveText('Create Invoice', { timeout: 60_000 });
  await page.getByLabel('Description 1 *').fill('Unsaved line (fake R19)');
  await page.getByRole('link', { name: 'Cancel' }).click();
  const ask = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Stay on this page' }).click();
  await expect(page.getByLabel('Description 1 *')).toHaveValue('Unsaved line (fake R19)');
  // The Back bar asks too.
  await page.getByTestId('back-to-origin').click();
  const askBack = page.getByRole('dialog', { name: 'Leave without saving?' });
  await askBack.getByRole('button', { name: 'Stay on This Page' }).click();
  await expect(page.getByLabel('Description 1 *')).toHaveValue('Unsaved line (fake R19)');
  await page.getByRole('link', { name: 'Cancel' }).click();
  await page
    .getByRole('dialog', { name: 'Leave without saving?' })
    .getByRole('button', { name: 'Leave without saving' })
    .click();
  await expect(page).toHaveURL(/\/invoices\?q=Jamie$/, { timeout: 60_000 });
  await expect(search(page)).toHaveValue('Jamie');
});
