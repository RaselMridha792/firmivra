// Payroll Review 3 F04 (firmivra-team #92): a saved pay period is selectable on the Payroll task.
// Create Task fills in the client's current period, each saved period in Payroll Runs has its own
// Create Task, and the saved task still names its period after reopening. Mock mode, as an Owner,
// on Green Leaf Café's payroll (a period in progress and saved periods around it). Synthetic data.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const GREEN = '0199c0f0-9c00-7000-8000-000000000001';

/** The client's current period and pay date, as its header shows them. */
async function currentPeriod(page: Page) {
  await page.goto(`${app}/payroll/clients/${GREEN}?tab=overview`);
  const stat = page.getByTestId('stat-period');
  await expect(stat).toContainText('Pay Date:', { timeout: 60_000 });
  await expect(stat).not.toContainText('No period yet');
  const period = ((await stat.locator('p').first().textContent()) ?? '').trim();
  const pay = ((await stat.getByText(/^Pay Date:/).textContent()) ?? '')
    .replace('Pay Date:', '')
    .trim();
  expect(period).toMatch(/^[A-Z][a-z]{2} \d{1,2} – [A-Z][a-z]{2} \d{1,2}, \d{4}$/);
  return { period, pay, details: `For pay period ${period} (pay date ${pay}).` };
}

test('F04: Create Task fills in the current pay period, and Cancel goes back', async ({ page }) => {
  const { details } = await currentPeriod(page);
  const origin = page.url();
  await page.getByTestId('quick-actions').getByRole('link', { name: 'Create Task' }).click();
  await expect(page).toHaveURL(/\/tasks\/new\?/);
  await expect(page.getByLabel('Description')).toHaveValue(details);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page).toHaveURL(origin);
});

test('F04: a period picked in Payroll Runs is on the saved task, and stays after reopening', async ({
  page,
}) => {
  const { period, details } = await currentPeriod(page);
  await page.getByRole('tab', { name: 'Payroll Runs', exact: true }).click();
  const runs = page.getByTestId('tab-runs');
  const row = runs
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: period, exact: true }) });
  await expect(row).toHaveCount(1);
  const origin = page.url();
  await row.getByRole('link', { name: `Create Task for ${period}` }).click();
  await expect(page).toHaveURL(/\/tasks\/new\?/);
  const description = page.getByLabel('Description');
  await expect(description).toHaveValue(details);

  const title = 'Fake: collect hours for the pay period';
  await page.locator('#tf-title').fill(title);
  await page.getByLabel('Task type').click();
  await page.getByRole('listbox', { name: 'Task types' }).getByRole('option').nth(1).click();
  await page.getByLabel('Assigned to').selectOption({ index: 1 });
  await page.locator('#tf-due').fill('2027-03-02');
  await page.getByRole('button', { name: 'Save Task' }).click();
  // Back on the Payroll Runs tab it was opened from.
  await expect(page).toHaveURL(origin, { timeout: 60_000 });
  await expect(page.getByTestId('tab-runs')).toBeVisible();

  // Reopened from the client's Tasks: the task names the period.
  await page.getByRole('tab', { name: 'Tasks', exact: true }).click();
  const item = page
    .getByRole('list', { name: 'Payroll tasks' })
    .getByRole('listitem')
    .filter({ hasText: title });
  await expect(item).toHaveCount(1);
  await item.getByRole('link', { name: title }).click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}/);
  await expect(page.getByText(details, { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}\/edit/);
  await expect(page.getByLabel('Description')).toHaveValue(details);
});
