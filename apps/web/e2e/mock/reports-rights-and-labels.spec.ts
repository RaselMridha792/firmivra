import { expect, test } from '@playwright/test';

// A report's page offers only what the person may do, and its chart fits a phone however many
// months it covers. Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

test('Staff without the Reports permissions are not offered Export, Schedule or Save', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/new-clients-month`);
  const actions = page.getByTestId('report-actions');
  // An Owner has them all.
  await expect(actions.getByRole('button', { name: 'Schedule Report', exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole('button', { name: 'Export', exact: true }).first()).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Save Report', exact: true })).toBeVisible();

  await page.evaluate(() => window.sessionStorage.setItem('fv-mock-role', 'STAFF'));
  await page.reload();
  await expect(page.getByTestId('report-table')).toBeVisible({ timeout: 60_000 });
  await expect(actions.getByRole('button', { name: 'Print', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Schedule Report', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save Report', exact: true })).toHaveCount(0);

  // With the permissions given to that member, they are back.
  await page.evaluate(() => window.sessionStorage.setItem('firmivra-mock:reports-rights', 'on'));
  await page.reload();
  await expect(actions.getByRole('button', { name: 'Schedule Report', exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole('button', { name: 'Export', exact: true }).first()).toBeVisible();
});

test('13 months of labels fit a 390 px screen: every second month is written', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/new-clients-month?range=custom&start=2026-01-01&end=2027-01-01`);
  const labels = page.getByTestId('chart-labels');
  await expect(labels).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('chart-point')).toHaveCount(13);
  await expect(labels.locator('li')).toHaveCount(13);
  await expect(labels.locator('span')).toHaveText([
    'Jan 2026',
    'Mar 2026',
    'May 2026',
    'Jul 2026',
    'Sep 2026',
    'Nov 2026',
    'Jan 2027',
  ]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
