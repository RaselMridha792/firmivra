import { expect, test } from '@playwright/test';

// Client Portal Review 3, R09: a year's firm status sits with its returns' own status, and a
// return's link opens Tax Returns on that return. Mock mode, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('R09: a year with a firm status also shows its returns status', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/taxes'));
  const years = page.getByRole('list', { name: 'Tax year status' });
  await expect(years).toContainText('We are preparing your return.', { timeout: 60_000 });
  await expect(years.getByTestId('year-return-status').first()).toContainText(
    /Your 2025 return status: .*In Progress/,
  );
});

test("R09: a return's link opens Tax Returns on that return", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/taxes'));
  const table = page.getByRole('table', { name: 'Your tax returns' });
  const row = table.locator('span[id^="return-"]', { hasText: '2023' }).first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  const id = ((await row.getAttribute('id')) ?? '').replace('return-', '');
  await page.goto(portal(`/lvp/taxes?return=${id}`));
  await expect(page.getByLabel('Tax Year', { exact: true })).toHaveValue('2023', {
    timeout: 60_000,
  });
  await expect(table.locator(`#return-${id}`)).toContainText('This return');
  await expect(table).not.toContainText('2025 Q3');
  // The address keeps the return, so a reload lands on it again.
  await page.reload();
  await expect(page.getByLabel('Tax Year', { exact: true })).toHaveValue('2023', {
    timeout: 60_000,
  });
});

test('R09: a return no longer listed says so', async ({ page }) => {
  await page.goto(portal('/lvp/taxes?return=00000000-0000-4000-8000-000000000999'));
  await expect(
    page.getByRole('status').filter({ hasText: "isn't in your list any more" }),
  ).toBeVisible({ timeout: 60_000 });
});

test("R09: a year chosen after a return's link is kept on reload", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/taxes'));
  const table = page.getByRole('table', { name: 'Your tax returns' });
  const row = table.locator('span[id^="return-"]', { hasText: '2023' }).first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  const id = ((await row.getAttribute('id')) ?? '').replace('return-', '');
  await page.goto(portal(`/lvp/taxes?return=${id}`));
  const year = page.getByLabel('Tax Year', { exact: true });
  await expect(year).toHaveValue('2023', { timeout: 60_000 });

  // The client picks another year: the return's focus ends, and the address keeps the year.
  const other = (
    await year
      .locator('option')
      .evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value))
  ).find((value) => /^\d{4}$/.test(value) && value !== '2023');
  expect(other, 'another tax year to choose').toBeTruthy();
  await year.selectOption(other!);
  await expect(page).toHaveURL(new RegExp(`[?&]year=${other}(&|$)`));
  await expect(page).not.toHaveURL(/return=/);
  await expect(year).toHaveValue(other!);

  await page.reload();
  await expect(page.getByLabel('Tax Year', { exact: true })).toHaveValue(other!, {
    timeout: 60_000,
  });
  await expect(table).not.toContainText('This return');
});
