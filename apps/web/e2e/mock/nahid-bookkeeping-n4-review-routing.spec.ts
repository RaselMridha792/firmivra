// Bookkeeping Review 3 (Flow-N4, approved by Rasel Dec 17 on team issue #65): a report or a
// reconciliation names who reviews it. Choose Reviewer offers the team, and for an Owner or
// Admin self-review and no review; the row and the reconciliation show the reviewer, and with no
// review, sending it approves it. Mock mode, as an Owner. Synthetic data only.
import { expect, test, type Locator, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const GREEN = '0199c0f0-b100-7000-8000-000000000001';

const reportsTab = async (page: Page) => {
  await page.goto(`${app}/bookkeeping/clients/${GREEN}?tab=reports`);
  const tab = page.getByTestId('reports-tab');
  await expect(tab).toBeVisible({ timeout: 60_000 });
  return tab;
};
const menuOf = async (page: Page, row: Locator, item: string) => {
  await row.getByRole('button', { name: /^Actions for / }).click();
  await page.getByRole('menuitem', { name: item }).click();
};

// A fixed day: the mock's records are dated back from today, so early in a year or a month "This
// Year" and "This Month" would leave them out.
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date('2026-12-15T12:00:00-05:00')));

test('a report: choose its reviewer, and with no review sending it approves it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const tab = await reportsTab(page);
  const row = tab
    .getByRole('row')
    .filter({ hasText: 'Profit & Loss' })
    .filter({ hasText: 'In Progress' })
    .first();
  // Not chosen yet: an Owner or Admin approves, as before.
  await expect(row.getByTestId('report-reviewer')).toHaveText('Reviewer: Owner or Admin');

  await menuOf(page, row, 'Choose Reviewer');
  const dialog = page.getByRole('dialog', { name: 'Choose Reviewer' });
  await expect(dialog.getByTestId('reviewer-now')).toHaveText('Now: Owner or Admin');
  const who = dialog.getByLabel('Who reviews it');
  await expect(who.locator('option')).toContainText([
    'Kevin Martin',
    'Self-review (I approve my own work)',
    'No review (approved when sent)',
  ]);
  // Read Only and Client Support members never review Bookkeeping work (Rasel, #1951).
  await expect(who.locator('option', { hasText: 'Riley Reader' })).toHaveCount(0);
  await expect(who.locator('option', { hasText: 'Casey Support' })).toHaveCount(0);
  const save = dialog.getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled();
  await who.selectOption({ label: 'Kevin Martin' });
  await page.screenshot({ path: test.info().outputPath('choose-reviewer-1440.png') });
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Reviewer saved.')).toBeVisible();
  await expect(row.getByTestId('report-reviewer')).toHaveText('Reviewer: Kevin Martin');
  await page.screenshot({ path: test.info().outputPath('report-reviewer-1440.png') });

  // No review: Send for Review approves it at once.
  const fresh = tab
    .getByRole('row')
    .filter({ hasText: 'Not Started' })
    .filter({ has: page.getByTestId('report-reviewer') })
    .first();
  const name = (await fresh
    .getByRole('button', { name: /^Actions for / })
    .getAttribute('aria-label'))!;
  const same = tab
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name, exact: true }) });
  await menuOf(page, fresh, 'Choose Reviewer');
  await dialog
    .getByLabel('Who reviews it')
    .selectOption({ label: 'No review (approved when sent)' });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Reviewer saved.')).toBeVisible();
  await expect(same.first().getByTestId('report-reviewer')).toHaveText('No review');
  await menuOf(page, same.first(), 'Start Report');
  await expect(page.getByText('Report started.')).toBeVisible();
  await menuOf(page, same.first(), 'Send for Review');
  await expect(page.getByText('Approved: no review step.')).toBeVisible();
});

test('a reconciliation: choose its reviewer before it goes for review', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${app}/bookkeeping/clients/${GREEN}?tab=reconciliation`);
  const panel = page.getByTestId('reconciliation-panel');
  await panel
    .getByRole('button', { name: 'Start reconciling Business Checking' })
    .click({ timeout: 60_000 });
  const start = page.getByRole('dialog');
  await start.getByLabel('Beginning balance ($)').fill('1000');
  await start.getByLabel('Ending balance ($)').fill('2000');
  await start.getByRole('button', { name: 'Start Reconciling' }).click();
  await expect(page).toHaveURL(/\/bookkeeping\/reconciliations\//);

  const reviewer = page.getByTestId('recon-reviewer');
  await expect(reviewer).toHaveText('Reviewer: Owner or Admin');
  await page.getByRole('button', { name: 'Choose Reviewer' }).click();
  const dialog = page.getByRole('dialog', { name: 'Choose Reviewer' });
  await dialog.getByLabel('Who reviews it').selectOption({ label: 'Sam Staff' });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Reviewer saved.')).toBeVisible();
  await expect(reviewer).toHaveText('Reviewer: Sam Staff');
  await page.screenshot({ path: test.info().outputPath('recon-reviewer-1440.png') });

  // In review the reviewer is fixed: Choose Reviewer goes; an Owner still approves or reopens.
  await page.getByRole('button', { name: 'Ready for Review' }).click();
  await expect(page.getByText('Ready for review.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose Reviewer' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve' })).toBeVisible();
});

test('Choose Reviewer on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const tab = await reportsTab(page);
  const row = tab.getByRole('row').filter({ hasText: 'In Progress' }).first();
  // On a phone the row keeps its status; Choose Reviewer says who reviews it now.
  await expect(row.getByTestId('report-reviewer')).toBeHidden();
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('report-reviewer-390.png') });
  await menuOf(page, row, 'Choose Reviewer');
  const dialog = page.getByRole('dialog', { name: 'Choose Reviewer' });
  await expect(dialog.getByLabel('Who reviews it')).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath('choose-reviewer-390.png') });
});
