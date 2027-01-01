// Bookkeeping Review 3 (Flow-N4 gap from the lead's Dec 25 live check on team issue #65): a report
// goes back only with a reason; the Reports tab shows "Sent back by <name>: <reason>" for every
// report type, on a phone too; the preparer's own note stays apart from the reason.
// Mock mode, as an Owner. Synthetic data only.
import { expect, test, type Locator, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const GREEN = '0199c0f0-b100-7000-8000-000000000001';
const shots = 'e2e/screenshots/nahid-bookkeeping-n4';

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
/** The same report's row, wherever its status moves it. */
const sameRow = async (page: Page, tab: Locator, row: Locator) => {
  const name = (await row
    .getByRole('button', { name: /^Actions for / })
    .getAttribute('aria-label'))!;
  return tab
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name, exact: true }) })
    .first();
};
const sendBack = async (page: Page, row: Locator, reason: string) => {
  await menuOf(page, row, 'Send Back');
  const dialog = page.getByRole('dialog', { name: 'Send the report back' });
  // No reason, no send back: the dialog says why and stays open.
  await dialog.getByRole('button', { name: 'Send Back' }).click();
  await expect(dialog.getByText('Say why the report goes back.')).toBeVisible();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Reason').fill(reason);
  await dialog.getByRole('button', { name: 'Send Back' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Sent back.')).toBeVisible();
};

// A fixed day: the mock's records are dated back from today, so early in a year or a month "This
// Year" and "This Month" would leave them out.
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date('2026-12-15T12:00:00-05:00')));

test('a P&L sent back shows who and why, and the preparer note stays its own', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const tab = await reportsTab(page);
  const pnl = await sameRow(
    page,
    tab,
    tab.getByRole('row').filter({ hasText: 'Profit & Loss' }).filter({ hasText: 'In Progress' }),
  );

  // The preparer writes a note in Open Draft and sends the report for review.
  await pnl.getByRole('button', { name: 'Open Draft' }).click();
  const draft = page.getByRole('dialog', { name: /Profit & Loss: Draft/ });
  await draft.getByLabel('Notes for the reviewer').fill('Rent for December was entered twice.');
  await draft.getByRole('button', { name: 'Send for Review' }).click();
  await expect(page.getByText('Sent for review.')).toBeVisible();
  await expect(pnl).toContainText('In Review');
  await expect(pnl.getByTestId('report-sent-back')).toHaveCount(0);

  await sendBack(page, pnl, 'The owner draws are in expenses. Move them to equity.');
  await expect(pnl).toContainText('In Progress');
  const line = pnl.getByTestId('report-sent-back');
  await expect(line).toContainText(
    'Sent back by Mock User: The owner draws are in expenses. Move them to equity.',
  );
  await pnl.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/sent-back-row-1440.png` });

  // Open Draft shows the reason, and the preparer's own note is unchanged.
  await pnl.getByRole('button', { name: 'Open Draft' }).click();
  await expect(draft.getByTestId('report-sent-back')).toContainText('Move them to equity.');
  await expect(draft.getByLabel('Notes for the reviewer')).toHaveValue(
    'Rent for December was entered twice.',
  );
  await page.screenshot({ path: `${shots}/sent-back-draft-1440.png` });
  await draft.getByRole('button', { name: 'Cancel' }).click();

  // Sent for review again, it no longer reads as sent back.
  await menuOf(page, pnl, 'Send for Review');
  await expect(pnl).toContainText('In Review');
  await expect(pnl.getByTestId('report-sent-back')).toHaveCount(0);
});

test('a Balance Sheet sent back shows the reason too, on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const tab = await reportsTab(page);
  const sheet = await sameRow(
    page,
    tab,
    tab.getByRole('row').filter({ hasText: 'Balance Sheet' }).filter({ hasText: 'Not Started' }),
  );
  await menuOf(page, sheet, 'Start Report');
  await expect(page.getByText('Report started.')).toBeVisible();
  await menuOf(page, sheet, 'Send for Review');
  await expect(sheet).toContainText('In Review');
  await sendBack(page, sheet, 'The loan balance does not match the lender statement.');
  await expect(sheet.getByTestId('report-sent-back')).toContainText(
    'Sent back by Mock User: The loan balance does not match the lender statement.',
  );

  await page.setViewportSize({ width: 390, height: 844 });
  const line = sheet.getByTestId('report-sent-back');
  await line.scrollIntoViewIfNeeded();
  await expect(line).toBeVisible();
  await expect(line).toContainText('lender statement.');
  await page.screenshot({ path: `${shots}/sent-back-row-390.png` });
});

test('a period goes back from review only with a reason, shown until it is sent for review again', async ({
  page,
}) => {
  const DAVIS = '0199c0f0-b100-7000-8000-000000000003';
  await page.goto(`${app}/bookkeeping/clients/${DAVIS}?tab=reconciliation`);
  await page
    .getByTestId('period-link')
    .filter({ hasText: 'Ready for Review' })
    .or(page.getByRole('row').filter({ hasText: 'Ready for Review' }).getByTestId('period-link'))
    .first()
    .click({ timeout: 60_000 });
  const period = page.getByTestId('period-page');
  await expect(period).toBeVisible();
  await page.getByRole('button', { name: 'Send Back' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send this period back' });
  await expect(dialog.getByRole('button', { name: 'Send Back' })).toBeDisabled();
  await dialog.getByLabel('Reason').fill('The card fee is in the wrong month.');
  await dialog.getByRole('button', { name: 'Send Back' }).click();
  await expect(page.getByText('Sent back.')).toBeVisible();
  const line = period.getByTestId('report-sent-back').first();
  await expect(line).toContainText('Sent back by Mock User: The card fee is in the wrong month.');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(line).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Mark Ready for Review' }).click();
  await expect(line).toHaveCount(0);
});
