import { expect, type Page, test } from '@playwright/test';

// Client Portal Review 3 R05: Your Business Documents filters by category, service, year and
// status over every shared file (not only the first 100), and Show all expands in place; the
// empty Payroll and Record Keeping pages keep Back to Resources. Mock mode, synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const rows = (page: Page) =>
  page.getByRole('table', { name: 'Your business documents' }).locator('tbody tr');

test.describe.configure({ timeout: 180_000 });

test('Year and Status filter the shared files, and Clear filters brings them back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/business'));
  await expect(rows(page).first()).toBeVisible({ timeout: 60_000 });
  const before = await rows(page).count();
  expect(before).toBeGreaterThan(1);

  await page.getByLabel('Year', { exact: true }).selectOption('2024');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('Tax_Return_2024.pdf');
  // The filter is in the address, so a reload keeps it.
  await expect(page).toHaveURL(/byear=2024/);
  await page.reload();
  await expect(rows(page)).toHaveCount(1, { timeout: 60_000 });

  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(rows(page)).toHaveCount(before);
  await page.getByLabel('Status', { exact: true }).selectOption({ label: "Can't be opened" });
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('Tax_Organizer_2025.pdf');
  await expect(rows(page)).toContainText("Can't be opened");
});

test('with more than 100 shared files, Show all and the filters cover every one', async ({
  page,
}) => {
  await page.addInitScript(() =>
    sessionStorage.setItem('firmivra-mock:portal-documents', 'shared-many'),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/business'));
  await expect(rows(page)).toHaveCount(5, { timeout: 60_000 });
  const showAll = page.getByRole('button', { name: /^Show all \d+ documents$/ });
  const total = Number((await showAll.textContent())!.match(/\d+/)![0]);
  expect(total).toBeGreaterThan(100);
  // The pager counts, pages and sorts the whole list, not only the five on screen.
  await expect(page.getByText(`Showing 1 – 5 of ${total} records`)).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText(`Showing 6 – 10 of ${total} records`)).toBeVisible();
  await page.getByRole('button', { name: /^Date Shared/ }).click();
  await expect(rows(page).first()).toContainText('Fake_Shared_Notice_001.pdf');
  await showAll.click();
  await expect(rows(page)).toHaveCount(total);
  // The same page, expanded.
  expect(new URL(page.url()).pathname).toBe('/lvp/business');
  await page.getByRole('button', { name: 'Show fewer' }).click();
  await expect(rows(page)).toHaveCount(5);

  // Two services share a title: the filter names it once and keeps the files of both.
  const service = page.getByLabel('Service', { exact: true });
  const names = (await service.locator('option').allTextContents()).map((n) => n.trim());
  expect(new Set(names).size).toBe(names.length);
  const shared = rows(page).first().locator('td').nth(2);
  await service.selectOption({ label: (await shared.textContent())!.trim() });
  await expect(page.getByText(/^Showing 1 – 5 of 1\d\d records$/)).toBeVisible();
  await service.selectOption('');

  // The oldest file comes after the first 100.
  await page.getByLabel('Year', { exact: true }).selectOption('2019');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('Fake_Shared_Notice_001.pdf');
});

for (const [path, empty] of [
  ['payroll', "Your firm hasn't added any payroll resources yet."],
  ['record-keeping', "Your firm hasn't added anything here yet."],
] as const) {
  test(`the empty ${path} page keeps Back to Resources, at phone width too`, async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem('firmivra-mock:portal-content', 'empty'));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(portal(`/lvp/resources/${path}`));
    await expect(page.getByText(empty)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Powered by Firmivra')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.getByRole('link', { name: 'Back to Resources' }).click();
    await expect(page).toHaveURL(portal('/lvp/business'), { timeout: 60_000 });
  });
}
