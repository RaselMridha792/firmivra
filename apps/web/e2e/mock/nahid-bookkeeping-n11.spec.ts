// Octavia's Bookkeeping Review 3, Flow-N11 (detail reports open their source records): a report
// row made of one category, the uncategorized lines or one account opens the client's
// Transactions with that filter and the report's dates. Mock mode, as an Owner. Synthetic data
// only.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
/** The bookkeeping ledger mock's Rent category, and the mock reports' period. */
const RENT = '0199c0f0-b960-7000-8000-000000000003';
const GREEN = '0199c0f0-b100-7000-8000-000000000001';

const openFigures = async (page: Page, name: string) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${app}/bookkeeping/reports`);
  await page
    .getByRole('button', { name: `Actions for ${name}` })
    .first()
    .click();
  await page.getByRole('menuitem', { name: 'Figures & Versions' }).click();
  const dialog = page.getByTestId('figures-dialog');
  await expect(dialog.getByTestId('report-totals')).toBeVisible({ timeout: 60_000 });
  return dialog;
};

test('Flow-N11: a P&L row opens its category’s transactions over the report’s dates', async ({
  page,
}) => {
  const dialog = await openFigures(page, 'Profit & Loss');
  const rent = dialog.getByTestId('figure-source').filter({ hasText: 'Rent' });
  await expect(rent).toHaveAttribute(
    'href',
    new RegExp(`\\?tab=transactions&categoryId=${RENT}&from=2026-10-01&to=2026-10-31$`),
  );
  await rent.click();
  await expect(page).toHaveURL(/\/bookkeeping\/clients\/[0-9a-f-]{36}\?tab=transactions&/);
  const tab = page.getByTestId('transactions-tab');
  await expect(tab).toBeVisible({ timeout: 60_000 });
  const filters = tab.getByTestId('transaction-filters');
  await expect(filters.getByLabel('Category')).toHaveValue(RENT);
  await expect(filters.getByLabel('From', { exact: true })).toHaveValue('2026-10-01');
  await expect(filters.getByLabel('To', { exact: true })).toHaveValue('2026-10-31');
});

test('Flow-N11: the Uncategorized row opens the Uncategorized view', async ({ page }) => {
  // The mock seeds P&Ls and Balance Sheets: add a Transaction Detail first.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${app}/bookkeeping/clients/${GREEN}?tab=reports`);
  const reports = page.getByTestId('reports-tab');
  await expect(reports).toBeVisible({ timeout: 60_000 });
  await reports.getByRole('button', { name: 'Generate Report' }).click();
  const setup = page.getByRole('dialog', { name: 'Generate Report' });
  await setup.getByLabel('Report').selectOption({ label: 'Transaction Detail' });
  await setup.getByLabel('Due Date (optional)').fill('2031-02-20');
  await setup.getByRole('button', { name: 'Add Report' }).click();
  await expect(setup).toHaveCount(0);
  const added = reports.getByRole('row').filter({ hasText: 'Transaction Detail' });
  await added.getByRole('button', { name: /^Actions for Transaction Detail/ }).click();
  await page.getByRole('menuitem', { name: 'Figures & Versions' }).click();
  const dialog = page.getByTestId('figures-dialog');
  const row = dialog.getByTestId('figure-source').filter({ hasText: 'Uncategorized' });
  await expect(row).toHaveAttribute('href', /[?&]status=UNCATEGORIZED&/);
  await row.click();
  const tab = page.getByTestId('transactions-tab');
  await expect(tab).toBeVisible({ timeout: 60_000 });
  await expect(
    tab.getByRole('tablist', { name: 'Transaction views' }).getByRole('tab', {
      name: /^Uncategorized/,
    }),
  ).toHaveAttribute('aria-selected', 'true');
});

test('Flow-N11: a filter edited by hand in the address is left out, not sent', async ({ page }) => {
  await page.goto(
    `${app}/bookkeeping/clients/${GREEN}?tab=transactions&status=LOST&categoryId=not-an-id&from=2026-10-01`,
  );
  const tab = page.getByTestId('transactions-tab');
  await expect(tab).toBeVisible({ timeout: 60_000 });
  await expect(
    tab.getByRole('tablist', { name: 'Transaction views' }).getByRole('tab', { name: /^All/ }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(tab.getByLabel('From', { exact: true })).toHaveValue('2026-10-01');
});

const addReport = async (page: Page, label: string, due: string) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${app}/bookkeeping/clients/${GREEN}?tab=reports`);
  const reports = page.getByTestId('reports-tab');
  await expect(reports).toBeVisible({ timeout: 60_000 });
  await reports.getByRole('button', { name: 'Generate Report' }).click();
  const setup = page.getByRole('dialog', { name: 'Generate Report' });
  await setup.getByLabel('Report').selectOption({ label });
  await setup.getByLabel('Due Date (optional)').fill(due);
  await setup.getByRole('button', { name: 'Add Report' }).click();
  await expect(setup).toHaveCount(0);
  const added = reports.getByRole('row').filter({ hasText: label });
  await added.getByRole('button', { name: new RegExp(`^Actions for ${label}`) }).click();
  await page.getByRole('menuitem', { name: 'Figures & Versions' }).click();
  return page.getByTestId('figures-dialog');
};

test('Flow-N11: the Refund Report lists the refunds and chargebacks it is made of', async ({
  page,
}) => {
  const dialog = await addReport(page, 'Refund Report', '2031-03-20');
  const records = dialog.getByTestId('report-records');
  await expect(records).toContainText('Refunds and chargebacks');
  const rows = records.getByTestId('refund-record');
  await expect(rows).toHaveCount(2, { timeout: 60_000 });
  // Newest first: the open chargeback, then the completed refund.
  await expect(rows.nth(0)).toContainText('Chargeback');
  await expect(rows.nth(0)).toContainText('Dispute Open');
  await expect(rows.nth(1)).toContainText('Damaged item');
  await expect(rows.nth(1)).toContainText('$125.00');
});

test('Flow-N11: the Settlement Report lists its payouts with the parts of each', async ({
  page,
}) => {
  const dialog = await addReport(page, 'Settlement Report', '2031-03-21');
  const row = dialog.getByTestId('report-records').getByTestId('settlement-record');
  await expect(row).toHaveCount(1, { timeout: 60_000 });
  await expect(row).toContainText('Stripe');
  await expect(row).toContainText('$1,000.00');
  await expect(row).toContainText('$29.00');
  await expect(row).toContainText('$951.00');
  await expect(row).toContainText('Matched');
});

test('Flow-N11 Refresh: the figures are worked out again and compared with the last version', async ({
  page,
}) => {
  const dialog = await addReport(page, 'Transaction Detail', '2031-03-22');
  await expect(dialog.getByTestId('report-totals')).toBeVisible({ timeout: 60_000 });
  // No version yet: nothing to compare with.
  await expect(dialog.getByTestId('changes-since-latest')).toHaveCount(0);
  const generate = page.getByRole('dialog').getByRole('button', { name: 'Generate Version' });
  await generate.click();
  await expect(dialog.getByTestId('report-versions')).toContainText('Version 1');
  await expect(dialog.getByTestId('changes-since-latest')).toHaveText(
    'No changes since Version 1: generating would store the same figures.',
  );
  await dialog.getByTestId('refresh-figures').click();
  await expect(dialog.getByTestId('refresh-figures')).toHaveText('Refresh figures');
  await generate.click();
  await expect(dialog.getByTestId('report-versions')).toContainText('Version 2');
  const changes = dialog.getByTestId('version-changes');
  await expect(changes).toHaveCount(1);
  await changes.getByText('What changed from Version 1').click();
  await expect(dialog.getByTestId('changes-version-2')).toHaveText('Same figures as Version 1.');
});
