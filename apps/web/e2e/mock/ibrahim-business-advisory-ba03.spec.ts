import { expect, test } from '@playwright/test';

// Business Advisory Review 3 BA-03 (Financials and goals), in mock mode as the Owner
// (mocks/business-advisory.ts): the chosen Financial Period stays selected after leaving the page
// and is used for new figures; only current figures can be corrected; a goal's progress rolls up
// from its milestones (one of two complete is 50%).
const YEAR = new Date().getUTCFullYear();
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/business-advisory`;

test('BA-03: the selected Financial Period stays after leaving the page, and new figures use it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/financial-analysis`);
  const section = page.getByTestId('ba-financials');
  await expect(section.getByRole('table', { name: 'Financial snapshots' })).toBeVisible({
    timeout: 60_000,
  });
  const from = `${YEAR - 2}-01-01`;
  const to = `${YEAR - 2}-12-31`;
  await section.getByLabel('Period from').fill(from);
  await section.getByLabel('Period to').fill(to);
  await expect(page).toHaveURL(new RegExp(`from=${from}.*to=${to}`));

  // Away to the client list and back by the address without the filters: still selected.
  await page.goto(`${base}/clients`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
  await page.goto(`${base}/financial-analysis`);
  await expect(section.getByLabel('Period from')).toHaveValue(from, { timeout: 60_000 });
  await expect(section.getByLabel('Period to')).toHaveValue(to);
  await expect(page).toHaveURL(new RegExp(`from=${from}`));

  // Add Figures starts on the chosen period.
  await section.getByRole('button', { name: 'Add Figures' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add Financial Figures' });
  await expect(dialog.getByLabel('Period start')).toHaveValue(from);
  await expect(dialog.getByLabel('Period end')).toHaveValue(to);
});

test('BA-03: only current figures can be corrected; a replaced row says Replaced', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/financial-analysis`);
  const section = page.getByTestId('ba-financials');
  const table = section.getByRole('table', { name: 'Financial snapshots' });
  await expect(table.getByRole('button', { name: /^Correct/ }).first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(section.getByTestId('financial-superseded')).toHaveCount(0);
  await table
    .getByRole('button', { name: /^Correct/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: 'Correct Financial Figures' });
  await dialog.getByLabel('Revenue ($)', { exact: true }).fill('234567');
  await dialog.getByLabel('Correction reason *').fill('Fake: a missed invoice');
  await dialog.getByRole('button', { name: 'Save Correction' }).click();
  await expect(page.getByText(/The earlier figures are kept\./)).toBeVisible();

  await section.getByLabel('Show corrections').check();
  const replaced = table.getByRole('row').filter({ has: page.getByTestId('financial-superseded') });
  await expect(replaced).toHaveCount(1);
  await expect(replaced).toContainText('Replaced');
  await expect(replaced.getByRole('button', { name: /^Correct/ })).toHaveCount(0);
  // The correction itself is current and can still be corrected.
  const current = table.getByRole('row').filter({ hasText: '$234,567' });
  await expect(current.getByRole('button', { name: /^Correct/ })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('ba03-replaced.png'), fullPage: true });
});

test('BA-03: completing one of two milestones moves the goal to 50%', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(base);
  const recent = page.getByTestId('recent-clients');
  await recent
    .getByRole('button', { name: 'Actions for Marcus Taylor' })
    .click({ timeout: 60_000 });
  await page.getByRole('menuitem', { name: 'Add Business Goal' }).click();
  const add = page.getByTestId('add-goal');
  await add.getByLabel('Goal', { exact: true }).fill('Fake rollup goal');
  await add.getByRole('button', { name: 'Add milestone' }).click();
  await add.getByRole('textbox', { name: 'Milestone 1' }).fill('Hire estimator');
  await add.getByRole('button', { name: 'Add milestone' }).click();
  await add.getByRole('textbox', { name: 'Milestone 2' }).fill('Open second office');
  await page.getByRole('dialog').getByRole('button', { name: 'Add Goal' }).click();
  await expect(page.getByText('Goal added: Fake rollup goal')).toBeVisible();

  // In-app navigation: a full page load would start the mock data over.
  await page.getByRole('link', { name: 'Goals & Milestones' }).first().click();
  const list = page.getByTestId('ba-goals');
  await list.getByRole('searchbox', { name: 'Search goals' }).fill('Fake rollup');
  await list
    .getByTestId('goal-link')
    .filter({ hasText: 'Fake rollup goal' })
    .click({ timeout: 60_000 });
  const form = page.getByTestId('edit-goal');
  await expect(form.getByTestId('milestones')).toContainText('0 of 2 done');
  await expect(form.getByLabel('Progress (%)')).toHaveValue('0');
  await form.getByLabel('Status of Hire estimator').selectOption('COMPLETED');
  await expect(form.getByTestId('milestones')).toContainText('1 of 2 done');
  await expect(form.getByLabel('Progress (%)')).toHaveValue('50');
  await expect(form.getByLabel('Status', { exact: true })).toHaveValue('IN_PROGRESS');
  await page.screenshot({ path: test.info().outputPath('ba03-goal-rollup.png'), fullPage: true });
  // Saving the goal keeps the rolled-up progress.
  await form.getByRole('button', { name: 'Save Goal' }).click();
  await expect(page.getByText('Goal saved: Fake rollup goal')).toBeVisible();
  await expect(list.getByRole('row').filter({ hasText: 'Fake rollup goal' })).toContainText('50%');
});
