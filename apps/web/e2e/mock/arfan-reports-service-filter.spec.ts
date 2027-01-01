import { expect, test } from '@playwright/test';

// Reports Review 3 Item 9: Revenue Summary's main Service Type dropdown filters by service, as
// More Filters > Service does. Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

// A fixed day: the mock's records are dated back from today, so early in a year or a month "This
// Year" and "This Month" would leave them out.
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date('2026-12-15T12:00:00-05:00')));

test('Service Type filters Revenue Summary and is kept with a saved report (Item 9)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/revenue-summary`);
  const filters = page.getByTestId('report-filters');
  const service = filters.getByLabel('Service Type');
  await expect(service).toBeEnabled();
  await expect(page.getByTestId('service-help')).toContainText('More Filters > Service');
  const kpis = page.getByTestId('report-kpis');
  await expect(kpis).toContainText('$');
  const all = (await kpis.textContent()) ?? '';

  await service.selectOption({ label: 'Tax Preparation' });
  await expect(kpis).not.toHaveText(all);
  const group = page.getByTestId('report-breakdown').getByLabel('Group by');
  await group.selectOption({ label: 'Service' });
  await expect(page.getByTestId('report-breakdown')).toContainText('Tax Preparation');
  await expect(page.getByTestId('report-breakdown')).not.toContainText('Bookkeeping');
  await expect(page.getByRole('list', { name: 'Active filters' })).toContainText('Tax Preparation');

  // It is the same filter as More Filters > Service: one row there, never two.
  await filters.getByRole('button', { name: 'More Filters (1)' }).click();
  await expect(page.getByTestId('more-filters').getByLabel('Value')).toHaveValue('Tax Preparation');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await service.selectOption({ label: 'Bookkeeping' });
  await expect(filters.getByRole('button', { name: 'More Filters (1)' })).toBeVisible();

  // Saved with the report.
  const filtered = (await kpis.textContent()) ?? '';
  await page.getByTestId('report-actions').getByRole('button', { name: 'Save Report' }).click();
  await page.getByRole('dialog').getByLabel('Report name').fill('Bookkeeping Money');
  await page.getByRole('dialog').getByRole('button', { name: 'Save Report' }).click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('list', { name: 'Active filters' })).toContainText('Bookkeeping');
  expect(filtered).not.toBe(all);

  // Clear All puts every service back.
  await page.goto(`${base}/revenue-summary`);
  await service.selectOption({ label: 'Payroll' });
  await page.getByRole('button', { name: 'Clear All' }).click();
  await expect(service).toHaveValue('');
});

test('A report without a service says so and keeps Service Type off (Item 9)', async ({ page }) => {
  await page.goto(`${base}/new-clients-month`);
  await expect(page.getByTestId('report-filters').getByLabel('Service Type')).toBeDisabled();
  await expect(page.getByTestId('filters-off')).toContainText('cannot be filtered by service');
  await expect(page.getByTestId('service-help')).toHaveCount(0);
});
