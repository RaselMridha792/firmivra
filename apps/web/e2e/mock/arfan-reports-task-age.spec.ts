import { expect, test } from '@playwright/test';

// Reports Review 3 R-N02 (Team builder): Task Age is a field, with when it starts and stops said
// where it is chosen and on the report. Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

// A fixed day: the mock's records are dated back from today, so early in a year or a month "This
// Year" and "This Month" would leave them out.
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date('2026-12-15T12:00:00-05:00')));

test('Task Age: the Team builder offers it with its start and stop, and the report shows both (R-N02)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/builder`);
  const step = page.getByTestId('step-1');
  await step.getByLabel('Report Category').selectOption('TEAM_PRODUCTIVITY');
  await step.getByLabel('Data Source').selectOption('tasks');
  await step.getByLabel('Report Name').fill('Task Ages');

  await page.getByRole('button', { name: 'About Task Age (days)' }).click();
  const tip = page.getByTestId('help-tip');
  await expect(tip).toContainText('Starts: the day the task is created');
  await expect(tip).toContainText('Stops: the day it is completed');
  await page.screenshot({ path: test.info().outputPath('builder.png') });
  await page.keyboard.press('Escape');

  await page.getByRole('checkbox', { name: 'Task Age (days)' }).check();
  await expect(page.getByTestId('selected-columns')).toContainText('Task Age (days)');
  await expect(page.getByTestId('preview-table')).toContainText('Task Age (days)');

  await page.getByRole('button', { name: 'Run Report' }).click();
  await expect(page).toHaveURL(/\/reports\/custom\?d=/);
  await expect(
    page.getByText(/Task Age is whole days from the day a task is created/),
  ).toBeVisible();
  const table = page.getByTestId('report-table');
  const heads = await table.locator('thead th').allInnerTexts();
  const at = (label: string) => heads.findIndex((h) => h.trim().startsWith(label));
  expect(at('Task Age (days)')).toBeGreaterThan(0);
  const rows = await table
    .locator('tbody tr')
    .evaluateAll((trs) =>
      trs.map((tr) => [...tr.children].map((c) => c.textContent?.trim() ?? '')),
    );
  // Open and completed tasks have an age; a canceled one has none.
  for (const r of rows)
    expect(r[at('Task Age (days)')]).toMatch(r[at('Status')] === 'CANCELLED' ? /^—$/ : /^\d+$/);
  expect(rows.map((r) => r[at('Status')])).toEqual(
    expect.arrayContaining(['OPEN', 'DONE', 'CANCELLED']),
  );
  await page.screenshot({ path: test.info().outputPath('task-age.png'), fullPage: true });
});
