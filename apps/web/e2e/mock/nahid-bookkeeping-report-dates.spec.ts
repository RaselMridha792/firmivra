// Octavia's Bookkeeping Review 3 (Report Setup): Generate Report has From and To calendar pickers
// and a Due Date picker of its own. The report links the client's period with exactly those dates
// (before, a typed "Period" name always used the current period's figures); for other dates it
// offers to add that period. Mock mode, as an Owner. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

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

test('Report Setup: From and To start at the current period; wrong dates say why', async ({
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
  await dialog.getByLabel('Due Date (optional)').fill('2031-01-15');
  await dialog.getByRole('button', { name: 'Add Report' }).click();
  await expect(dialog).toHaveCount(0);
  const pnl = tab.getByRole('row').filter({ hasText: 'Profit & Loss' }).filter({ hasText: label });
  await expect(pnl.first()).toContainText('Jan 15, 2031');

  // Days no period has yet: the dialog says so and adds the period only when asked.
  ({ tab, dialog } = await openDialog(page));
  await dialog.getByLabel('Report').selectOption({ label: 'Balance Sheet' });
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
    tab.getByRole('row').filter({ hasText: 'Balance Sheet' }).filter({
      hasText: 'Nov 3 – Nov 20, 2026',
    }),
  ).toHaveCount(1);

  // The period now exists, so the same dates link it without asking again.
  ({ tab, dialog } = await openDialog(page, false));
  await dialog.getByLabel('Report').selectOption({ label: 'Cash Flow' });
  await dialog.getByLabel('Due Date (optional)').fill('2031-03-15');
  await dialog.getByLabel('From', { exact: true }).fill('2026-11-03');
  await dialog.getByLabel('To', { exact: true }).fill('2026-11-20');
  await dialog.getByRole('button', { name: 'Add Report' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    tab.getByRole('row').filter({ hasText: 'Cash Flow' }).filter({
      hasText: 'Nov 3 – Nov 20, 2026',
    }),
  ).toHaveCount(1);
});

test('Report Setup at 375 px: the pickers stack and the dialog never scrolls sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 740 });
  const { dialog } = await openDialog(page);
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
