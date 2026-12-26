import { expect, type Page, test } from '@playwright/test';

// Staff Management Review 3, R09 (owner decision, Dec 23) in mock mode, as the Owner: the Total
// Staff card of Teams & Departments counts every staff account, inactive ones included (the rule
// of "Total assigned"), and names each part, so Active and Total never read as one number. The
// mock has 11 synthetic people: 8 active, Sam Whitley invited, Iris Novak locked, Victor Lane
// inactive. Hana Kim is the sixth.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const HANA = '0199c0a0-0a00-7000-8000-000000000006';
const slow = { timeout: 60_000 };

const card = (page: Page, label: string) =>
  page.getByTestId('groups-kpis').locator('> div').filter({ hasText: label });
const kpi = async (page: Page, id: string) => {
  const value = page.getByTestId(`kpi-${id}`).getByTestId('kpi-value');
  await expect(value).toHaveText(/^\d+$/, slow);
  return Number(await value.textContent());
};

test('Total Staff counts inactive accounts and names each part', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/team/departments'));
  const breakdown = page.getByTestId('total-staff-breakdown');
  await expect(breakdown).toHaveText(
    '11 total · 8 active · 1 invited · 1 locked · 1 inactive',
    slow,
  );
  await expect(card(page, 'Total Staff')).toContainText('11');
  // Active Staff keeps its own number and its share of the total.
  await expect(card(page, 'Active Staff')).toContainText('8');
  await expect(card(page, 'Active Staff')).toContainText('73% active');
  await expect(page.getByTestId('staff-total-rule')).toHaveText(
    'Total Staff counts every staff account in the firm: active, invited, locked and inactive. Active Staff counts only the accounts that are active.',
  );
  // Only the Total Staff card carries the breakdown.
  await expect(breakdown).toHaveCount(1);
  await expect(card(page, 'Total Staff').getByTestId('total-staff-breakdown')).toHaveCount(1);

  // The same cards and rule on the Teams and Org Chart tabs.
  await page.getByRole('link', { name: 'Teams', exact: true }).click();
  await expect(breakdown).toHaveText(
    '11 total · 8 active · 1 invited · 1 locked · 1 inactive',
    slow,
  );
  await expect(page.getByTestId('staff-total-rule')).toBeVisible();
});

test('the cards agree with Staff Management and the directory, before and after a deactivation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/team'));
  expect([
    await kpi(page, 'total'),
    await kpi(page, 'active'),
    await kpi(page, 'inactive'),
  ]).toEqual([11, 8, 1]);
  // The directory lists the inactive account the total counts.
  await page.getByTestId('kpi-inactive').click();
  await expect(page).toHaveURL(app('/team/directory?status=inactive'), slow);
  await expect(page.getByTestId('staff-name')).toHaveText([/Victor Lane/], slow);

  // Deactivate Hana (the mock keeps its data while the app is not reloaded).
  await page.goto(app(`/team/${HANA}`));
  await expect(page.getByLabel('First Name *')).toHaveValue('Hana', slow);
  await page
    .getByTestId('quick-actions')
    .getByRole('button', { name: 'Deactivate Account' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Deactivate Account' });
  await dialog.getByRole('button', { name: /^Deactivate/ }).click();
  await expect(page.getByTestId('staff-profile')).toContainText('Deactivated', slow);

  // Back in Staff Management without a reload: one fewer active, one more inactive, same total.
  await page
    .getByTestId('sidebar-menu')
    .getByRole('link', { name: 'Staff Management', exact: true })
    .click();
  await expect(page.getByTestId('page-title')).toHaveText('Staff Management', slow);
  expect([
    await kpi(page, 'total'),
    await kpi(page, 'active'),
    await kpi(page, 'inactive'),
  ]).toEqual([11, 7, 2]);
  // Teams & Departments says the same: the inactive account stays in Total Staff.
  await page.getByTestId('kpi-departments').click();
  await expect(page.getByTestId('total-staff-breakdown')).toHaveText(
    '11 total · 7 active · 1 invited · 1 locked · 2 inactive',
    slow,
  );
  await expect(card(page, 'Total Staff')).toContainText('11');
  await expect(card(page, 'Active Staff')).toContainText('64% active');
});

test('at 390 px the breakdown wraps inside its card', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app('/team/departments'));
  await expect(page.getByTestId('total-staff-breakdown')).toBeVisible(slow);
  const [scroll, inner] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  expect(scroll).toBeLessThanOrEqual(inner);
  const box = await card(page, 'Total Staff').boundingBox();
  const text = await page.getByTestId('total-staff-breakdown').boundingBox();
  expect(text && box && text.x + text.width <= box.x + box.width).toBe(true);
});
