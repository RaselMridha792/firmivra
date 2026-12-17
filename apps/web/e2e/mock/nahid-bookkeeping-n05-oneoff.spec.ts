// Octavia's Bookkeeping Review 3, N05 one-off: "The test rejected the entered due date." She did
// not record the date, so Rasel (Dec 12) asked for each likely cause: today's date, a date typed
// with the keyboard, a US time zone in the evening, and Staff starting from the client's
// Bookkeeping workspace. Each saves the due date as entered and goes back to that workspace.
// N05 recurring (Dec 15 live check): a daily series set up from the workspace comes back there
// and names the series it saved. Mock mode. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const GREEN = '0199c0f0-b100-7000-8000-000000000001';

/** Opens Create Task from the workspace and fills everything but the due date. */
const startTask = async (page: Page, title: string, assignee?: string) => {
  await page.goto(`${app}/bookkeeping/clients/${GREEN}?tab=overview`);
  await expect(page.getByTestId('quick-actions')).toBeVisible({ timeout: 60_000 });
  const origin = page.url();
  await page.getByRole('link', { name: 'Create Task' }).first().click();
  await expect(page).toHaveURL(/\/tasks\/new\?/);
  await page.locator('#tf-title').fill(title);
  await page.getByLabel('Task type').click();
  await page.getByRole('listbox', { name: 'Task types' }).getByRole('option').nth(1).click();
  await page
    .getByLabel('Assigned to')
    .selectOption(assignee === undefined ? { index: 1 } : { label: assignee });
  return origin;
};

/** Saves, lands back on the workspace, and finds the task with its due date there. */
const saveAndFind = async (page: Page, origin: string, title: string, due: RegExp) => {
  await page.getByRole('button', { name: 'Save Task' }).click();
  await expect(page).toHaveURL(origin, { timeout: 60_000 });
  await expect(page.getByTestId('quick-actions')).toBeVisible();
  const row = page
    .getByRole('list', { name: 'Bookkeeping tasks' })
    .getByRole('listitem')
    .filter({ hasText: title });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(due);
};

test.describe('in the firm’s evening, from a US time zone', () => {
  // 20:30 on Dec 14 in Los Angeles is 23:30 in New York (the firm) and Dec 15 in UTC.
  test.use({ timezoneId: 'America/Los_Angeles' });

  test("N05 one-off: today's date saves as today, not the day after", async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-15T04:30:00Z'));
    const title = 'Fake: due today, entered in the evening';
    const origin = await startTask(page, title);
    await page.locator('#tf-due').fill('2026-12-14');
    await saveAndFind(page, origin, title, /Dec 14, 2026/);
  });
});

test('N05 one-off: a due date typed with the keyboard (MM/DD/YYYY) saves', async ({ page }) => {
  const title = 'Fake: due date typed, not picked';
  const origin = await startTask(page, title);
  const due = page.locator('#tf-due');
  // Focus lands on the month part, as a Tab from the field before it does.
  await due.focus();
  await page.keyboard.type('03022031');
  await expect(due).toHaveValue('2031-03-02');
  await saveAndFind(page, origin, title, /Mar 2, 2031/);
});

test('N05 one-off: Staff start from the client’s Bookkeeping workspace and come back to it', async ({
  page,
}) => {
  await page.addInitScript(() => window.sessionStorage.setItem('fv-mock-role', 'STAFF'));
  const title = 'Fake: Staff one-off task';
  // Before the fix Staff had no one to choose here: the list came from the team directory, which
  // is Owner and Admin only. Staff now see the firm's members and give the task to themselves.
  const origin = await startTask(page, title, 'Sam Staff');
  expect(origin).toContain(`/bookkeeping/clients/${GREEN}`);
  await page.locator('#tf-due').fill('2031-04-10');
  await saveAndFind(page, origin, title, /Apr 10, 2031/);
});

test('N05 recurring: a daily series ending after two, set up from the workspace, comes back there and opens', async ({
  page,
}) => {
  await page.goto(`${app}/bookkeeping/clients/${GREEN}?tab=overview`);
  await expect(page.getByTestId('quick-actions')).toBeVisible({ timeout: 60_000 });
  const origin = new URL(page.url());
  await page.getByRole('link', { name: 'Create Task' }).first().click();
  await expect(page).toHaveURL(/\/tasks\/new\?/);
  await page.getByRole('switch', { name: 'Recurring Task' }).click();
  await expect(page).toHaveURL(/\/tasks\/recurring\/new\?/);
  const title = 'Fake: daily bank feed check';
  await page.locator('#rf-title').fill(title);
  await page.getByLabel('Task type').click();
  await page.getByRole('listbox', { name: 'Task types' }).getByRole('option').nth(1).click();
  await page.getByLabel('Assign To *').selectOption({ index: 1 });
  await page.locator('#rf-interval').fill('1');
  await page.getByLabel('Unit').selectOption('DAY');
  await page.getByRole('radio', { name: /End after/ }).check();
  await page.getByRole('spinbutton', { name: 'Occurrences', exact: true }).fill('2');
  await page.getByTestId('series-save').click();

  // Back on the same workspace tab, naming what was saved.
  await expect(page).toHaveURL(
    new RegExp(`${origin.pathname}\\?tab=overview&savedSeries=[0-9a-f-]{36}$`),
    { timeout: 60_000 },
  );
  const saved = page.getByTestId('saved-series');
  await expect(saved).toContainText(title);
  await saved.getByRole('link', { name: 'View series' }).click();
  await expect(page).toHaveURL(/\/tasks\/recurring\/[0-9a-f-]{36}\?from=/);
  await expect(page.getByTestId('series-title')).toHaveText(title);

  // Back, then Dismiss takes the note away.
  await page.goBack();
  await expect(saved).toBeVisible({ timeout: 60_000 });
  await saved.getByRole('button', { name: 'Dismiss' }).click();
  await expect(saved).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${origin.pathname}\\?tab=overview$`));
});
