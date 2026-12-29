import { expect, test } from '@playwright/test';

// Reports Review 3 R04, Item 11: Client Retention, Clients by Service and Client Lifecycle are in
// Quick Reports and in the builder, each with its cohort, service or lifecycle rule. Synthetic
// data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

test.beforeEach(({ page }) => page.setViewportSize({ width: 1440, height: 1000 }));

test('Client Retention opens from Quick Reports, by month joined, with its rate and cohort rule', async ({
  page,
}) => {
  await page.goto(base);
  await page.getByTestId('quick-reports').getByRole('link', { name: 'Client Retention' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Client Retention');
  await expect(page.getByText(/by the month they joined: Client Since/)).toBeVisible();
  await expect(page.getByText(/not archived and not Inactive/)).toBeVisible();
  const table = page.getByTestId('report-table');
  for (const head of ['Joined Month', 'Retained', 'Left', 'Retention Rate'])
    await expect(table.locator('thead')).toContainText(head);
  await expect(table.locator('tbody tr').first()).toContainText(/^\d{4}-\d{2}/);
  await expect(table.locator('tbody tr').first()).toContainText('%');
  await page.screenshot({ path: test.info().outputPath('retention.png'), fullPage: true });
});

test('Clients by Service counts a client once for each service and says so', async ({ page }) => {
  await page.goto(base);
  await page.getByTestId('quick-reports').getByRole('link', { name: 'Clients by Service' }).click();
  await expect(page.getByText(/A client with two services counts once in each/)).toBeVisible();
  const table = page.getByTestId('report-table');
  await expect(table.locator('th').first()).toContainText('Service');
  await expect(table).toContainText('Tax Preparation');
});

test('Client Lifecycle lists the stages in order, as of today, the archived last', async ({
  page,
}) => {
  await page.goto(base);
  await page.getByTestId('quick-reports').getByRole('link', { name: 'Client Lifecycle' }).click();
  await expect(page.getByText(/It is not limited to a date range/)).toBeVisible();
  const rows = page.getByTestId('report-table').locator('tbody tr');
  await expect(rows.first()).toContainText('NEW');
  await expect(rows.last()).toContainText('ARCHIVED');
  await expect(page.getByTestId('report-filters').getByLabel('Date Range')).toBeDisabled();
});

test('the builder offers the three under Client, with their date rules', async ({ page }) => {
  await page.goto(`${base}/builder`);
  const step = page.getByTestId('step-1');
  await step.getByLabel('Report Category').selectOption('CLIENT');
  const source = step.getByLabel('Data Source');
  await source.selectOption('client_retention');
  await page.getByRole('button', { name: 'About Joined', exact: true }).click();
  await expect(page.getByTestId('help-tip')).toContainText('when Client Since is blank');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('preview-table')).toContainText('Lifecycle Stage');

  await source.selectOption('client_services');
  await expect(page.getByTestId('no-range')).toBeVisible();
  await expect(page.getByTestId('preview-table')).toContainText('Bookkeeping');

  await source.selectOption('client_lifecycle');
  await page.getByRole('button', { name: 'About In Stage Since' }).click();
  await expect(page.getByTestId('help-tip')).toContainText('last status change');
});
