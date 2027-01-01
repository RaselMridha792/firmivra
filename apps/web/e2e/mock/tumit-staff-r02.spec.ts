import { type Page, expect, test } from '@playwright/test';

// Staff Management Review 3, R02 in mock mode, as an owner: each summary card opens the list of
// exactly what it counts, and the Staff Directory keeps its place (search, department, status,
// page, scroll) through a person's pages and back: Back to Staff Management, Cancel, the unsaved
// changes question and the browser's Back. The mock (mocks/staff-management.ts) has 11 synthetic
// people: 8 active, Iris Novak locked, Sam Whitley invited, Victor Lane deactivated; 7
// departments, Human Resources inactive.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
// A route not yet compiled in `next dev` can take a while on its first visit.
const slow = { timeout: 60_000 };

const cardValue = async (page: Page, id: string) => {
  const value = page.getByTestId(`kpi-${id}`).getByTestId('kpi-value');
  await expect(value).toHaveText(/^\d+$/);
  return Number(await value.textContent());
};
const names = (page: Page) => page.getByTestId('staff-name');
/** The people listed, by name (the mock lists the newest first). */
const listed = (page: Page) =>
  names(page).evaluateAll((links) => links.map((a) => a.lastChild?.textContent ?? '').sort());
const status = (page: Page) => page.getByLabel('Status', { exact: true });
const department = (page: Page) => page.getByLabel('Department', { exact: true });
const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));
/** Scrolls the list down and gives the place it settled at. */
const scrollDown = async (page: Page, y: number) => {
  await page.evaluate((top) => window.scrollTo(0, top), y);
  const at = await scrollY(page);
  expect(at).toBeGreaterThan(0);
  return at;
};

test('each summary card opens the list of what it counts', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/team'));
  const total = await cardValue(page, 'total');
  const active = await cardValue(page, 'active');
  const inactive = await cardValue(page, 'inactive');
  const departments = await cardValue(page, 'departments');
  expect([total, active, inactive, departments]).toEqual([11, 8, 1, 6]);

  // Total Staff: every status.
  await page.getByTestId('kpi-total').click();
  await expect(page).toHaveURL(app('/team/directory'), slow);
  await expect(page.getByTestId('page-title')).toHaveText('Staff Directory');
  await expect(status(page)).toHaveValue('all');
  await expect(page.getByText(`Showing 1 – 10 of ${total} staff members`)).toBeVisible();

  // Active Staff: only active people, as many as the card said.
  await page.goBack();
  await page.getByTestId('kpi-active').click();
  await expect(page).toHaveURL(app('/team/directory?status=active'), slow);
  await expect(status(page)).toHaveValue('active');
  await expect(names(page)).toHaveCount(active);
  await expect(page.getByText(`Showing 1 – ${active} of ${active} staff members`)).toBeVisible();
  await expect(page.getByTestId('staff-status')).toHaveText(Array<string>(active).fill('Active'));

  // Inactive Staff: the deactivated.
  await page.goBack();
  await page.getByTestId('kpi-inactive').click();
  await expect(page).toHaveURL(app('/team/directory?status=inactive'), slow);
  await expect(status(page)).toHaveValue('inactive');
  await expect(names(page)).toHaveCount(inactive);
  await expect(names(page).first()).toContainText('Victor Lane');
  await expect(page.getByTestId('staff-status')).toHaveText(['Inactive']);

  // Departments: the active ones (the inactive Human Resources is not counted, nor listed).
  await page.goBack();
  await page.getByTestId('kpi-departments').click();
  await expect(page).toHaveURL(app('/team/departments?status=active'), slow);
  await expect(status(page)).toHaveValue('active');
  const list = page.getByRole('table', { name: 'Departments' });
  await expect(list.locator('tbody tr')).toHaveCount(departments);
  await expect(list).not.toContainText('Human Resources');
  await status(page).selectOption('all');
  await expect(list.locator('tbody tr')).toHaveCount(departments + 1);
});

test('an invitation that is revoked moves to the Inactive card and its list', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/team'));
  expect(await cardValue(page, 'inactive')).toBe(1);
  await page.getByRole('button', { name: 'Actions for Sam Whitley' }).click();
  await page.getByRole('menuitem', { name: 'Revoke Invitation' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke Invitation' }).click();
  await expect(page.getByTestId('staff-result')).toContainText('invitation was revoked');
  await expect(page.getByTestId('kpi-inactive').getByTestId('kpi-value')).toHaveText('2');
  await expect(page.getByTestId('kpi-total').getByTestId('kpi-value')).toHaveText('11');

  await page.getByTestId('kpi-inactive').click();
  await expect(page).toHaveURL(app('/team/directory?status=inactive'), slow);
  await expect(names(page)).toHaveCount(2);
  await expect.poll(() => listed(page)).toEqual(['Sam Whitley', 'Victor Lane']);
});

test('the directory keeps its filters and scroll through a person’s pages', async ({ page }) => {
  // A short window, so the list is longer than the screen.
  await page.setViewportSize({ width: 1440, height: 520 });
  await page.goto(app('/team/directory'));
  await expect(names(page)).toHaveCount(10);

  // The filters live in the address.
  await status(page).selectOption('active');
  await expect(page).toHaveURL(app('/team/directory?status=active'));
  await department(page).selectOption({ label: 'Tax' });
  await expect(page).toHaveURL(/\/team\/directory\?department=[0-9a-f-]{36}&status=active$/);
  await page.getByLabel('Search staff').fill('tax');
  await expect(page).toHaveURL(/\?search=tax&department=[0-9a-f-]{36}&status=active$/);
  await expect.poll(() => listed(page)).toEqual(['Daniel Okafor', 'Lena Fischer']);
  const filtered = page.url();

  // Cancel on Edit Staff: the same list.
  await names(page).filter({ hasText: 'Daniel Okafor' }).click();
  await expect(page).toHaveURL(/\/team\/[0-9a-f-]{36}$/, slow);
  const cancel = page.getByRole('link', { name: 'Cancel' });
  await expect(cancel).toHaveAttribute(
    'href',
    new URL(filtered).pathname + new URL(filtered).search,
  );
  await cancel.click();
  await expect(page).toHaveURL(filtered, slow);
  await expect(page.getByLabel('Search staff')).toHaveValue('tax');
  await expect(status(page)).toHaveValue('active');
  await expect(department(page).locator('option:checked')).toHaveText('Tax');
  await expect.poll(() => listed(page)).toEqual(['Daniel Okafor', 'Lena Fischer']);

  // Unsaved changes, then Discard Changes: still the same list.
  await names(page).filter({ hasText: 'Daniel Okafor' }).click();
  await page.getByLabel('Job Title *').fill('Senior Tax Preparer', slow);
  await page.getByRole('link', { name: 'Cancel' }).click();
  await page.getByTestId('unsaved-discard').click();
  await expect(page).toHaveURL(filtered, slow);
  await expect.poll(() => listed(page)).toEqual(['Daniel Okafor', 'Lena Fischer']);

  // The scroll comes back too: Back to Staff Management, from the row menu's View Profile.
  await page.getByLabel('Search staff').fill('');
  await department(page).selectOption({ label: 'All Departments' });
  await expect(page).toHaveURL(app('/team/directory?status=active'));
  await expect(names(page)).toHaveCount(8);
  let at = await scrollDown(page, 260);
  await page.getByRole('button', { name: 'Actions for Rosa Delgado' }).click();
  await page.getByRole('menuitem', { name: 'View Profile' }).click();
  await expect(page).toHaveURL(/\/team\/[0-9a-f-]{36}\/security$/, slow);
  await page.getByRole('link', { name: 'Back to Staff Management' }).click();
  await expect(page).toHaveURL(app('/team/directory?status=active'), slow);
  await expect(status(page)).toHaveValue('active');
  await expect(names(page)).toHaveCount(8);
  await expect.poll(() => scrollY(page)).toBe(at);

  // Back to Staff Management on Edit Staff, from the person's name.
  at = await scrollDown(page, 200);
  await names(page).filter({ hasText: 'Rosa Delgado' }).click();
  await expect(page).toHaveURL(/\/team\/[0-9a-f-]{36}$/, slow);
  await page.getByRole('link', { name: 'Back to Staff Management' }).click();
  await expect(page).toHaveURL(app('/team/directory?status=active'), slow);
  await expect(names(page)).toHaveCount(8);
  await expect.poll(() => scrollY(page)).toBe(at);

  // The browser's Back.
  at = await scrollDown(page, 230);
  await names(page).filter({ hasText: 'Theo Grant' }).click();
  await expect(page).toHaveURL(/\/team\/[0-9a-f-]{36}$/, slow);
  await page.goBack();
  await expect(page).toHaveURL(app('/team/directory?status=active'), slow);
  await expect(status(page)).toHaveValue('active');
  await expect(names(page)).toHaveCount(8);
  await expect.poll(() => scrollY(page)).toBe(at);
});

test('the directory keeps its page and page size', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/team/directory'));
  await expect(page.getByText('Showing 1 – 10 of 11 staff members')).toBeVisible();
  await page.getByRole('navigation', { name: 'Pagination' }).getByLabel('Next').click();
  await expect(page).toHaveURL(app('/team/directory?page=2'));
  await expect(page.getByText('Showing 11 – 11 of 11 staff members')).toBeVisible();
  await expect(names(page)).toHaveCount(1);
  const last = await listed(page);

  await names(page).first().click();
  await expect(page).toHaveURL(/\/team\/[0-9a-f-]{36}$/, slow);
  await page.getByRole('link', { name: 'Back to Staff Management' }).click();
  await expect(page).toHaveURL(app('/team/directory?page=2'), slow);
  await expect(page.getByText('Showing 11 – 11 of 11 staff members')).toBeVisible();
  await expect.poll(() => listed(page)).toEqual(last);

  // Browser Back from the person's page, too.
  await names(page).first().click();
  await expect(page).toHaveURL(/\/team\/[0-9a-f-]{36}$/, slow);
  await page.goBack();
  await expect(page).toHaveURL(app('/team/directory?page=2'), slow);
  await expect.poll(() => listed(page)).toEqual(last);

  // An address someone was sent opens the same list; a changed filter starts at page 1 again.
  await page.goto(app('/team/directory?status=active&size=25'));
  await expect(status(page)).toHaveValue('active');
  await expect(names(page)).toHaveCount(8);
  await page.goto(app('/team/directory?page=2'));
  await expect.poll(() => listed(page)).toEqual(last);
  await status(page).selectOption('active');
  await expect(page).toHaveURL(app('/team/directory?status=active'));
  await expect(names(page)).toHaveCount(8);
});

test('the directory on Staff Management keeps its place as well', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto(app('/team'));
  await expect(names(page)).toHaveCount(10);
  await status(page).selectOption('locked');
  await expect(page).toHaveURL(app('/team?status=locked'));
  await expect(names(page)).toHaveText([/Iris Novak/]);
  const at = await scrollDown(page, 300);

  await names(page).first().click();
  await expect(page).toHaveURL(/\/team\/[0-9a-f-]{36}$/, slow);
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(app('/team?status=locked'), slow);
  await expect(page.getByTestId('page-title')).toHaveText('Staff Management');
  await expect(status(page)).toHaveValue('locked');
  await expect(names(page)).toHaveText([/Iris Novak/]);
  await expect.poll(() => scrollY(page)).toBe(at);

  // With no list opened before, the way back is Staff Management itself.
  await page.evaluate(() => window.sessionStorage.clear());
  const href = await names(page).first().getAttribute('href');
  await page.goto(app(href ?? '/team'));
  await expect(page.getByRole('link', { name: 'Back to Staff Management' })).toHaveAttribute(
    'href',
    '/team',
    slow,
  );
});

test('the directory fits a phone at 390 px with its filters kept', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app('/team/directory?status=active'));
  await expect(status(page)).toHaveValue('active');
  await expect(names(page)).toHaveCount(8);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
