import { expect, test, type Locator } from '@playwright/test';

// SA-SUB-R1 (Q34): seat usage levels in Super Admin > Subscriptions, mock mode. Amber from 80
// percent, red from 100 percent, "Over limit" above it, the same in the list, the detail and
// Manage Seats. Fixtures: Blue Ridge 8/10 (80%), Lakeshore 1/1 (100%), Coastal 15/14 (107%).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const admin = (path: string) => `http://admin.localhost:${port}${path}`;

const percentIn = (scope: Locator, value: string) => scope.getByText(value, { exact: true });

test('the list colours usage by level and marks a firm over its limit', async ({ page }) => {
  await page.goto(admin('/subscriptions'));
  const blueRidge = page.getByRole('row', { name: /Sample Blue Ridge Tax/ });
  await expect(percentIn(blueRidge, '80%')).toHaveClass(/text-warning/);
  await expect(blueRidge.getByText('Over limit')).toHaveCount(0);

  const lakeshore = page.getByRole('row', { name: /Example Lakeshore Books/ });
  await expect(percentIn(lakeshore, '100%')).toHaveClass(/text-danger/);
  await expect(lakeshore.getByText('Over limit')).toHaveCount(0);

  const coastal = page.getByRole('row', { name: /Sample Coastal Advisory/ });
  await expect(coastal).toContainText('15 / 14');
  await expect(percentIn(coastal, '107%')).toHaveClass(/text-danger/);
  await expect(coastal.getByText('Over limit')).toBeVisible();
});

test('the detail and Manage Seats show the same numbers and state', async ({ page }) => {
  await page.goto(admin('/subscriptions'));
  await page
    .getByRole('row', { name: /Sample Coastal Advisory/ })
    .getByTestId('open-subscription')
    .click();
  const panel = page.getByRole('dialog').or(page.getByRole('complementary')).last();
  await expect(panel).toContainText('15 / 14');
  await expect(percentIn(panel, '107%').first()).toHaveClass(/text-danger/);
  await expect(panel.getByText('Over limit').first()).toBeVisible();

  await page.getByRole('button', { name: 'Manage Seats' }).click();
  const dialog = page.getByRole('dialog', { name: /Seats/ });
  await expect(dialog).toContainText('15 of 14 seats used');
  await expect(percentIn(dialog, '107%')).toHaveClass(/text-danger/);
  await expect(dialog.getByText('Over limit')).toBeVisible();
});
