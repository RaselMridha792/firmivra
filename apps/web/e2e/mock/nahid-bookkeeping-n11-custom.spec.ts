import { expect, test, type Page } from '@playwright/test';

// Bookkeeping Review 3 (Flow-N11, Custom reports): a Custom report is set up before review with
// its title, sections, account and category filters and notes, then recalculated from the
// client's ledger. Mock mode, as an Owner (mocks/bookkeeping.ts works the figures out from the
// definition, as the API does). Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const GREEN = '0199c0f0-b100-7000-8000-000000000001';
const shots = 'e2e/screenshots/nahid-bookkeeping-n11';

const addCustom = async (page: Page, name: string) => {
  await page.goto(`${app}/bookkeeping/clients/${GREEN}?tab=reports`);
  const reports = page.getByTestId('reports-tab');
  await expect(reports).toBeVisible({ timeout: 60_000 });
  await reports.getByRole('button', { name: 'Generate Report' }).click();
  const setup = page.getByRole('dialog', { name: 'Generate Report' });
  await setup.getByLabel('Report').selectOption({ label: 'Custom' });
  await setup.getByLabel('Name').fill(name);
  await setup.getByLabel('Due Date (optional)').fill('2031-03-01');
  await setup.getByRole('button', { name: 'Add Report' }).click();
  await expect(setup).toHaveCount(0);
  return reports;
};
const menu = async (page: Page, reports: import('@playwright/test').Locator, name: string) => {
  await reports
    .getByRole('row')
    .filter({ hasText: name })
    .getByRole('button', { name: new RegExp(`^Actions for ${name}`) })
    .click();
};

test('Flow-N11: a Custom report is set up with sections, filters and notes, then recalculated', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const reports = await addCustom(page, 'Fake lender summary');

  // Before setup: no figures, and it says how to set it up.
  await menu(page, reports, 'Fake lender summary');
  await page.getByRole('menuitem', { name: 'Figures & Versions' }).click();
  const figures = page.getByTestId('figures-dialog');
  await expect(figures).toContainText('Set up this custom report first');
  await page.keyboard.press('Escape');
  await expect(figures).toHaveCount(0);

  await menu(page, reports, 'Fake lender summary');
  await page.getByRole('menuitem', { name: 'Edit Custom Report' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Custom Report' });
  const save = dialog.getByRole('button', { name: 'Save & Recalculate' });
  await expect(dialog.getByLabel('Title')).toHaveValue('Fake lender summary');
  // The P&L sections are chosen to start with; none at all is refused.
  for (const s of ['Income', 'Cost of goods sold', 'Expenses'])
    await dialog.getByLabel(s, { exact: true }).uncheck();
  await expect(dialog.getByText('Choose at least one section.')).toBeVisible();
  await expect(save).toBeDisabled();
  await dialog.getByLabel('Title').fill(' ');
  await expect(dialog.getByText('Enter a title.')).toBeVisible();

  await dialog.getByLabel('Title').fill('Fake lender P&L');
  await dialog.getByLabel('Income', { exact: true }).check();
  await dialog.getByLabel('Expenses', { exact: true }).check();
  await dialog.getByLabel('Money in and out by account').check();
  const categories = dialog.getByRole('group', { name: 'Categories' });
  await expect(categories).toContainText('All categories');
  await categories.getByLabel('Sales Revenue').check();
  await categories.getByLabel('Rent').check();
  await expect(categories).toContainText('2 chosen');
  await dialog.getByLabel('Notes').fill('Fake: prepared for the lender.');
  await save.click();
  await expect(page.getByText('Custom report saved and recalculated.')).toBeVisible();

  const out = dialog.getByRole('region', { name: 'Recalculated figures' });
  await expect(out).toContainText('Sales');
  await expect(out).toContainText('$12,500.00');
  // Rent only: Office Supplies is filtered out.
  await expect(out).toContainText('Rent');
  await expect(out).not.toContainText('Office Supplies');
  await expect(out).toContainText('By account');
  await expect(out.getByTestId('figures-notes')).toContainText(
    'Only these categories: Rent, Sales Revenue.',
  );
  await expect(out.getByTestId('figures-notes')).toContainText('Fake: prepared for the lender.');
  await page.screenshot({ path: `${shots}/custom-report-1440.png`, fullPage: true });

  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
  // The new title on the list; the definition opens again as saved.
  await expect(reports.getByRole('row').filter({ hasText: 'Fake lender P&L' })).toHaveCount(1);
  await menu(page, reports, 'Fake lender P&L');
  await page.getByRole('menuitem', { name: 'Edit Custom Report' }).click();
  await expect(dialog.getByLabel('Cost of goods sold', { exact: true })).not.toBeChecked();
  await expect(dialog.getByLabel('Money in and out by account')).toBeChecked();
  await expect(dialog.getByRole('group', { name: 'Categories' }).getByLabel('Rent')).toBeChecked();
  await expect(dialog.getByLabel('Notes')).toHaveValue('Fake: prepared for the lender.');
});

test('Flow-N11 at 390 px: the Custom report setup fits without sideways scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const reports = await addCustom(page, 'Fake phone summary');
  await menu(page, reports, 'Fake phone summary');
  await page.getByRole('menuitem', { name: 'Edit Custom Report' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Custom Report' });
  await dialog.getByRole('button', { name: 'Save & Recalculate' }).click();
  await expect(dialog.getByRole('region', { name: 'Recalculated figures' })).toBeVisible();
  const box = page.locator('dialog[open]');
  expect(await box.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: `${shots}/custom-report-390.png` });
});
