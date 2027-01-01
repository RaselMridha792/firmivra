import { expect, test } from '@playwright/test';

// Reports Review 3 R03: Bookkeeping, Payroll and Communications in the builder, the Quick Reports
// and the dashboard. Not Connected shows only when nothing is connected, and never a made-up
// number. The mock firm has no accounting software (but four bookkeeping clients), no payroll
// provider and no runs, and an email channel. Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

test.beforeEach(({ page }) => page.setViewportSize({ width: 1440, height: 1000 }));

// A fixed day: the mock's records are dated back from today, so early in a year or a month "This
// Year" and "This Month" would leave them out.
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date('2026-12-15T12:00:00-05:00')));

test('the dashboard says Not Connected only where there is nothing to show (R03)', async ({
  page,
}) => {
  await page.goto(base);
  const cards = page.getByTestId('category-cards');
  for (const name of ['Bookkeeping Reports', 'Payroll Reports', 'Communications Reports'])
    await expect(cards.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByTestId('not-connected-payroll')).toContainText(
    'No payroll provider is connected yet',
  );
  await expect(page.getByTestId('not-connected-bookkeeping')).toHaveCount(0);
  await expect(page.getByTestId('not-connected-communications')).toHaveCount(0);
  await cards.screenshot({ path: test.info().outputPath('cards.png') });
});

test('Bookkeeping keeps the firm’s clients and says their software is not connected (R03)', async ({
  page,
}) => {
  await page.goto(`${base}/bookkeeping-status`);
  const banner = page.getByTestId('category-not-connected-banner');
  await expect(banner).toContainText('No client’s accounting software is connected yet');
  await expect(banner.getByRole('link', { name: /Go to Bookkeeping/ })).toHaveAttribute(
    'href',
    '/bookkeeping',
  );
  const table = page.getByTestId('report-table');
  await expect(table.locator('tbody tr')).toHaveCount(4);
  await expect(table).toContainText('Not connected');
  await expect(table).not.toContainText('Provider Not Connected');
  await page.screenshot({ path: test.info().outputPath('bookkeeping.png'), fullPage: true });
});

test('Payroll with no provider and no runs is an empty state, not a zero (R03)', async ({
  page,
}) => {
  await page.goto(`${base}/payroll-summary`);
  await expect(page.getByTestId('category-not-connected-banner')).toContainText(
    'No payroll provider is connected yet',
  );
  await expect(page.getByTestId('report-table')).toContainText('Provider Not Connected');
  await expect(page.getByRole('link', { name: /Connect in Integrations/ }).first()).toHaveAttribute(
    'href',
    '/integrations',
  );
});

test('Communications has a channel: its campaigns, with no Not Connected note (R03)', async ({
  page,
}) => {
  await page.goto(`${base}/communication-performance`);
  await expect(page.getByTestId('report-table')).toContainText('Year-end checklist');
  await expect(page.getByTestId('category-not-connected-banner')).toHaveCount(0);
  await expect(page.getByText('Opened is blank when the channel reported none.')).toBeVisible();
});

test('the builder offers the categories with their sources, layouts and filters (R03)', async ({
  page,
}) => {
  await page.goto(`${base}/builder`);
  const category = page.getByTestId('step-1').getByLabel('Report Category');
  const columns = page.getByTestId('selected-columns');

  await category.selectOption('BOOKKEEPING');
  await expect(page.getByTestId('builder-not-connected')).toBeVisible();
  await expect(columns).toContainText('Accounting Software');
  await expect(page.getByTestId('preview-table')).toContainText('MISSING_DOCUMENTS');
  // A list as of today: the range is off and says why.
  await expect(page.getByTestId('step-3').getByLabel('Date Range')).toBeDisabled();
  await expect(page.getByTestId('no-range')).toBeVisible();
  await page.getByTestId('step-4').getByLabel('Group By').selectOption('status');
  await expect(page.getByTestId('preview-table')).toContainText('ON_TRACK');

  await category.selectOption('PAYROLL');
  // The grouping belongs to the old source, so the builder asks before it resets.
  await page.getByRole('button', { name: 'Change and Reset' }).click();
  await expect(page.getByTestId('builder-not-connected')).toContainText(
    'No payroll provider is connected yet',
  );
  await expect(columns).toContainText('Gross Pay');
  await expect(page.getByTestId('step-3').getByLabel('Date Range')).toBeEnabled();
  await expect(page.getByTestId('no-range')).toHaveCount(0);

  await category.selectOption('COMMUNICATIONS');
  await expect(page.getByTestId('builder-not-connected')).toHaveCount(0);
  await expect(columns).toContainText('Channel');
  await expect(page.getByTestId('preview-table')).toContainText('Office hours');
  await page.getByRole('button', { name: 'About Delivered' }).click();
  await expect(page.getByTestId('help-tip')).toContainText('confirmed');
  await page.screenshot({ path: test.info().outputPath('builder.png') });
});
