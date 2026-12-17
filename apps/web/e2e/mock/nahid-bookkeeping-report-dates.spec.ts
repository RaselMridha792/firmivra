// Octavia's Bookkeeping Review 3 (Report Setup, Flow-N3): Generate Report has From and To calendar
// pickers (As of for a Balance Sheet), a Due Date picker of its own, and the basis and P&L source
// chosen in the dialog. The report links the client's period with those dates (before, a typed
// "Period" name always used the current period's figures); for other dates it offers to add that
// period. Rasel (#1866): a Quarterly Review or Year-to-Date Summary goes without a period only when
// its label gives the API back the chosen dates. Mock mode, as an Owner. Synthetic data only.
import { expect, test, type Locator, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const GREEN = '0199c0f0-b100-7000-8000-000000000001';

/** Opens Generate Report; reload false keeps the mock data the test added (it lives in the page). */
const openDialog = async (page: Page, reload = true) => {
  if (reload) await page.goto(`${app}/bookkeeping/clients/${GREEN}?tab=reports`);
  const tab = page.getByTestId('reports-tab');
  await expect(tab).toBeVisible({ timeout: 60_000 });
  await tab.getByRole('button', { name: 'Generate Report' }).click();
  const dialog = page.getByRole('dialog', { name: 'Generate Report' });
  await expect(dialog).toBeVisible();
  return { tab, dialog };
};

/** Cash basis, and for a P&L the synced ledger: the choices Add Report waits for. */
const choose = async (dialog: Locator, pnl = true) => {
  await dialog.getByLabel('Accounting basis').selectOption('CASH');
  if (pnl) await dialog.getByLabel(/^Connected accounting software/).check();
};

test('Report Setup: From and To start at the current period; basis, source and wrong dates say why', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { dialog } = await openDialog(page);
  const from = dialog.getByLabel('From', { exact: true });
  const to = dialog.getByLabel('To', { exact: true });
  const due = dialog.getByLabel('Due Date (optional)');
  const add = dialog.getByRole('button', { name: 'Add Report' });
  await expect(from).toHaveAttribute('type', 'date');
  await expect(to).toHaveAttribute('type', 'date');
  await expect(due).toHaveAttribute('type', 'date');
  expect(await from.inputValue()).toMatch(/^\d{4}-\d{2}-01$/);
  expect(await to.inputValue()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await expect(dialog.getByTestId('report-period-label')).toContainText('Shown as');
  // Flow-N3: the basis is chosen here; Add Report waits for it.
  await expect(dialog.getByLabel('Accounting basis')).toHaveValue('');
  await expect(add).toBeDisabled();
  await choose(dialog);
  await expect(add).toBeEnabled();

  // To before From.
  await to.fill('2026-01-01');
  await from.fill('2026-02-01');
  await expect(dialog).toContainText('To cannot be before From.');
  await expect(add).toBeDisabled();
  await to.fill('2026-02-28');
  await expect(dialog.getByTestId('report-period-label')).toHaveText('Shown as February 2026');

  // A Due Date in the past.
  await due.fill('2020-01-01');
  await expect(dialog).toContainText('Choose today or a later date.');
  await expect(add).toBeDisabled();
  await due.fill('2031-01-15');
  await expect(add).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath('report-setup-1440.png') });

  // Reports with no basis (Missing Documents) do not ask for one.
  await dialog.getByLabel('Report').selectOption({ label: 'Missing Documents' });
  await expect(dialog.getByLabel('Accounting basis')).toHaveCount(0);
  await expect(dialog.getByTestId('report-pnl-source')).toHaveCount(0);
});

test('Report Setup: the current period links as it is; other dates add their period first', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  let { tab, dialog } = await openDialog(page);
  const label = (await dialog.getByTestId('report-period-label').innerText()).replace(
    'Shown as ',
    '',
  );
  await choose(dialog);
  await dialog.getByLabel('Due Date (optional)').fill('2031-01-15');
  await dialog.getByRole('button', { name: 'Add Report' }).click();
  await expect(dialog).toHaveCount(0);
  const pnl = tab.getByRole('row').filter({ hasText: 'Profit & Loss' }).filter({ hasText: label });
  await expect(pnl.first()).toContainText('Jan 15, 2031');
  await expect(pnl.first()).toContainText('Cash');

  // Days no period has yet: the dialog says so and adds the period only when asked.
  ({ tab, dialog } = await openDialog(page));
  await dialog.getByLabel('Report').selectOption({ label: 'Cash Flow' });
  await choose(dialog, false);
  // A due date keeps the new row on the first page (the list puts the latest due first).
  await dialog.getByLabel('Due Date (optional)').fill('2031-02-15');
  await dialog.getByLabel('From', { exact: true }).fill('2026-11-03');
  await dialog.getByLabel('To', { exact: true }).fill('2026-11-20');
  await expect(dialog.getByTestId('report-period-label')).toHaveText(
    'Shown as Nov 3 – Nov 20, 2026',
  );
  await dialog.getByRole('button', { name: 'Add Report' }).click();
  await expect(dialog.getByTestId('report-period-missing')).toContainText(
    'No period from Nov 3, 2026 to Nov 20, 2026 yet.',
  );
  await expect(dialog.getByRole('button', { name: 'Add Period and Report' })).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath('report-setup-missing-1440.png') });
  await dialog.getByRole('button', { name: 'Add Period and Report' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    tab.getByRole('row').filter({ hasText: 'Cash Flow' }).filter({
      hasText: 'Nov 3 – Nov 20, 2026',
    }),
  ).toHaveCount(1);

  // The period now exists, so the same dates link it without asking again.
  ({ tab, dialog } = await openDialog(page, false));
  await dialog.getByLabel('Report').selectOption({ label: 'Trial Balance' });
  await choose(dialog, false);
  await dialog.getByLabel('Due Date (optional)').fill('2031-03-15');
  await dialog.getByLabel('From', { exact: true }).fill('2026-11-03');
  await dialog.getByLabel('To', { exact: true }).fill('2026-11-20');
  await dialog.getByRole('button', { name: 'Add Report' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    tab.getByRole('row').filter({ hasText: 'Trial Balance' }).filter({
      hasText: 'Nov 3 – Nov 20, 2026',
    }),
  ).toHaveCount(1);
});

test('Rasel (#1866): a Quarterly Review over other dates than a quarter asks for a period; a whole quarter goes as it is', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const first = await openDialog(page);
  const tab = first.tab;
  let dialog = first.dialog;
  await dialog.getByLabel('Report').selectOption({ label: 'Quarterly Review' });
  await choose(dialog);
  await dialog.getByLabel('Due Date (optional)').fill('2031-04-15');
  await dialog.getByLabel('From', { exact: true }).fill('2026-11-03');
  await dialog.getByLabel('To', { exact: true }).fill('2026-11-20');
  await dialog.getByRole('button', { name: 'Add Report' }).click();
  // Before, this went without a period and the API found no quarter in its label.
  await expect(dialog.getByTestId('report-period-missing')).toContainText(
    'No period from Nov 3, 2026 to Nov 20, 2026 yet.',
  );

  // A whole calendar quarter: its label "Q4 2026" gives the API back these dates.
  await dialog.getByLabel('From', { exact: true }).fill('2026-10-01');
  await dialog.getByLabel('To', { exact: true }).fill('2026-12-31');
  await expect(dialog.getByTestId('report-period-missing')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add Report' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    tab.getByRole('row').filter({ hasText: 'Quarterly Review' }).filter({ hasText: 'Q4 2026' }),
  ).toHaveCount(1);

  // A Year-to-Date Summary starts on January 1; other days say so.
  ({ dialog } = await openDialog(page, false));
  await dialog.getByLabel('Report').selectOption({ label: 'Year-to-Date Summary' });
  await choose(dialog);
  await dialog.getByLabel('From', { exact: true }).fill('2026-11-03');
  await dialog.getByLabel('To', { exact: true }).fill('2026-11-20');
  await expect(dialog).toContainText('A Year-to-Date Summary starts on January 1.');
  await expect(dialog.getByRole('button', { name: 'Add Report' })).toBeDisabled();
});

test('Flow-N3: a Balance Sheet is as of one day, and links the period ending then', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { tab, dialog } = await openDialog(page);
  await dialog.getByLabel('Report').selectOption({ label: 'Balance Sheet' });
  await expect(dialog.getByLabel('From', { exact: true })).toHaveCount(0);
  await expect(dialog.getByTestId('report-pnl-source')).toHaveCount(0);
  const asOf = dialog.getByLabel('As of');
  await expect(asOf).toHaveAttribute('type', 'date');
  await choose(dialog, false);
  await dialog.getByLabel('Due Date (optional)').fill('2031-05-15');
  await asOf.fill('2026-11-20');
  await expect(dialog.getByTestId('report-period-label')).toHaveText('Balances as of Nov 20, 2026');
  await dialog.getByRole('button', { name: 'Add Report' }).click();
  await expect(dialog.getByTestId('report-period-missing')).toContainText(
    'No period ends on Nov 20, 2026 yet. Add one from Nov 1, 2026',
  );
  await page.screenshot({ path: test.info().outputPath('report-setup-as-of-1440.png') });
  await dialog.getByRole('button', { name: 'Add Period and Report' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    tab.getByRole('row').filter({ hasText: 'Balance Sheet' }).filter({
      hasText: 'Nov 1 – Nov 20, 2026',
    }),
  ).toHaveCount(1);
});

test('Report Setup at 375 px: the pickers stack and the dialog never scrolls sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 740 });
  const { dialog } = await openDialog(page);
  await choose(dialog);
  await dialog.getByLabel('From', { exact: true }).fill('2026-12-15');
  await dialog.getByLabel('To', { exact: true }).fill('2027-01-15');
  await dialog.getByRole('button', { name: 'Add Report' }).click();
  await expect(dialog.getByTestId('report-period-missing')).toBeVisible();
  const from = await dialog.getByLabel('From', { exact: true }).boundingBox();
  const to = await dialog.getByLabel('To', { exact: true }).boundingBox();
  expect(to!.y).toBeGreaterThan(from!.y + from!.height - 1);
  const box = page.locator('dialog[open]');
  expect(await box.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(1);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({ path: test.info().outputPath('report-setup-375.png') });
});

test('RP01–RP03 (Dec 15 live check): a P&L set up in the new dialog generates a version and downloads its CSV', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { tab, dialog } = await openDialog(page);
  await choose(dialog);
  await dialog.getByLabel('Due Date (optional)').fill('2031-01-20');
  await dialog.getByRole('button', { name: 'Add Report' }).click();
  await expect(dialog).toHaveCount(0);
  const row = tab.getByRole('row').filter({ hasText: 'Profit & Loss' }).filter({
    hasText: 'Jan 20, 2031',
  });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: /^Actions for Profit & Loss/ }).click();
  await page.getByRole('menuitem', { name: 'Figures & Versions' }).click();
  const figures = page.getByTestId('figures-dialog');
  await expect(figures.getByTestId('report-totals')).toContainText('Net income');
  // Generate Version is in the dialog's footer, outside the figures.
  await page.getByRole('dialog').getByRole('button', { name: 'Generate Version' }).click();
  const versions = figures.getByTestId('report-versions');
  await expect(versions).toContainText('Version 1');
  await expect(versions.getByRole('link', { name: 'Download CSV' })).toHaveAttribute(
    'href',
    /\/api\/v1\/business\/bookkeeping\/reports\/[0-9a-f-]{36}\/versions\/1\/csv$/,
  );
});
