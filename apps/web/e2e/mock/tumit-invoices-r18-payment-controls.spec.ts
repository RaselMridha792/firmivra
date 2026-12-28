import { expect, type Page, test } from '@playwright/test';

// Invoices Review 3 R18: payment controls and access. Record Payment refuses $0, a negative amount
// and more than the balance; the Client Statement lists only what the client was sent, its totals
// are those of its rows, its status labels are the list's, it keeps the client and dates through
// Back, and it prints every row with the firm, client and days; Staff see no money actions and no
// links to the Owner's and Admins' settings. Mock mode. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 180_000 });

const cents = (text: string) => Math.round(Number(text.replace(/[^0-9.-]/g, '')) * 100);

test('Record Payment refuses $0, a negative amount and more than the balance', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  await page
    .getByRole('tablist', { name: 'Invoice views' })
    .getByRole('tab', { name: /^Overdue/ })
    .click({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Actions for INV-2026-0098' }).click();
  await page.getByRole('menuitem', { name: 'Record Payment' }).click();
  await expect(page.getByTestId('selected-invoice')).toContainText('INV-2026-0098');
  const amount = page.getByLabel('Amount Received ($) *');
  const record = page.getByRole('button', { name: 'Record Payment' });
  await amount.fill('0');
  await record.click();
  await expect(page.getByText('Record at least $0.01')).toBeVisible();
  await amount.fill('-5');
  await record.click();
  await expect(
    page.getByText(/Record at least \$0\.01|Enter an amount like 125\.50/),
  ).toBeVisible();
  await amount.fill('225.01');
  await record.click();
  await expect(page.getByText('Enter at most $225.00')).toBeVisible();
  // Nothing was recorded: the page is still Record Payment.
  await expect(page.getByTestId('selected-invoice')).toContainText('INV-2026-0098');
});

/** The statement's rows: number, total, paid, balance and status, as shown. */
async function statementRows(page: Page) {
  const table = page.getByRole('table', { name: 'Statement invoices' });
  await expect(table.locator('tbody tr').first()).toBeVisible({ timeout: 60_000 });
  return table
    .locator('tbody tr')
    .evaluateAll((trs) =>
      trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => (td.textContent ?? '').trim())),
    );
}

test('Client Statement: only what was sent, totals of its rows, kept through Back, printed whole', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices/statement'));
  await page
    .getByLabel('Client', { exact: true })
    .selectOption({ label: 'Jamie Sample' }, { timeout: 60_000 });
  await page.getByLabel('From', { exact: true }).fill('2020-01-01');
  const rows = await statementRows(page);
  const numbers = rows.map((r) => r[0]);
  // The draft and the invoice still waiting for its Send On day were never sent.
  expect(numbers).not.toContain('INV-2026-0107');
  expect(numbers).not.toContain('INV-2026-0106');
  expect(numbers).toContain('INV-2026-0098');
  // The totals are the rows' (a canceled invoice is listed and not counted).
  // The status cell starts with the invoice's status tag (a Sent tag may follow it).
  const billed = rows.filter((r) => !r[6]?.startsWith('Canceled'));
  const sum = (col: number) => billed.reduce((n, r) => n + cents(r[col] ?? '0'), 0);
  const totals = page.getByTestId('statement-totals');
  const figure = async (label: string) =>
    cents(
      await totals
        .locator('div', { has: page.getByText(label, { exact: true }) })
        .locator('dd')
        .innerText(),
    );
  expect(await figure('Billed')).toBe(sum(3));
  expect(await figure('Paid')).toBe(sum(4));
  expect(await figure('Balance due')).toBe(sum(5));
  // The same status label as the list's.
  expect(rows.find((r) => r[0] === 'INV-2026-0098')?.[6]).toMatch(/^Overdue/);
  await expect(page).toHaveURL(/[?&]client=[^&]+/);
  await expect(page).toHaveURL(/[?&]from=2020-01-01/);

  // Back from an invoice opens the statement as it was left.
  await page.getByRole('link', { name: 'INV-2026-0098', exact: true }).click();
  await expect(page.getByTestId('page-title')).toHaveText('INV-2026-0098', { timeout: 60_000 });
  await page.goBack();
  await expect(page.getByLabel('Client', { exact: true })).toHaveValue(/.+/, { timeout: 60_000 });
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('2020-01-01');
  expect((await statementRows(page)).map((r) => r[0])).toEqual(numbers);

  // Printed: the firm, the client and the days on top, every row, no filters.
  await page.emulateMedia({ media: 'print' });
  const header = page.getByTestId('statement-print-header');
  await expect(header).toBeVisible();
  await expect(header).toContainText('Statement for Jamie Sample');
  await expect(header).toContainText('01/01/2020');
  await expect(page.getByLabel('Client', { exact: true })).toBeHidden();
  expect(await statementRows(page)).toHaveLength(rows.length);
});

test('Staff see no money actions and no links to the Owner and Admin settings', async ({
  page,
}) => {
  await page.addInitScript(() => window.sessionStorage.setItem('fv-mock-role', 'STAFF'));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  await expect(page.getByTestId('page-title')).toHaveText('Invoices & Payments', {
    timeout: 60_000,
  });
  const tools = page.getByRole('complementary', { name: 'Invoice tools' });
  await expect(tools.getByRole('link', { name: 'Client Statement' })).toBeVisible();
  for (const name of [
    'Invoice Templates',
    'Create Invoice',
    'Record Payment',
    'Payment Link Generator',
    'Setting Up Payments',
    'Manage Payment Settings',
  ])
    await expect(tools.getByRole('link', { name })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Payment Settings' })).toHaveCount(0);

  const first = page.getByTestId('invoice-row').first().getByRole('link').first();
  const number = (await first.innerText()).trim();
  await first.click();
  const detail = page.getByTestId('invoice-detail');
  await expect(page.getByTestId('page-title')).toHaveText(number, { timeout: 60_000 });
  for (const name of ['Edit', 'Record Payment', 'Duplicate'])
    await expect(detail.getByRole('link', { name, exact: true })).toHaveCount(0);
  await expect(detail.getByRole('button', { name: 'Cancel Invoice' })).toHaveCount(0);
});
