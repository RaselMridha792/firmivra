import { expect, test } from '@playwright/test';

// Reports Review 3 row 04: Edit Schedule changes timing, range and recipients on the same schedule,
// from the library's menu and from the overview. Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

test('Edit Schedule opens with what it has and changes that schedule', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/library?tab=scheduled`);
  const table = page.getByRole('table', { name: 'Scheduled reports' });
  const row = table.getByRole('row').filter({ hasText: 'Weekly Revenue Report' });
  await expect(row).toContainText('Every Monday at 8:00 AM');
  const before = await table.getByRole('row').count();
  await row.getByRole('button', { name: 'Actions for Weekly Revenue Report' }).click();
  await page.getByRole('menuitem', { name: 'Edit Schedule' }).click();

  const dialog = page.getByRole('dialog', { name: 'Edit Schedule' });
  await expect(dialog.getByLabel('Schedule name')).toHaveValue('Weekly Revenue Report');
  await expect(dialog.getByLabel('How often')).toHaveValue('WEEKLY');
  await expect(dialog.getByLabel('Each run covers')).toHaveValue('this_month');
  await expect(dialog.getByLabel(/Sam Staff/)).toBeDisabled();
  await dialog.getByLabel('How often').selectOption('MONTHLY');
  await dialog.getByLabel('Day of the month').fill('15');
  await dialog.getByLabel('At', { exact: true }).fill('09:30');
  await dialog.getByLabel('Each run covers').selectOption('last_month');
  await dialog.getByLabel('Adam Admin').check();
  await expect(dialog.getByTestId('next-run')).toContainText(/Next run: .* 15, .* 9:30 AM/);
  await page.screenshot({ path: test.info().outputPath('edit-schedule.png') });
  await dialog.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByText('Schedule updated.')).toBeVisible();
  await expect(row).toContainText('15th of each month at 9:30 AM');
  await expect(table.getByRole('row')).toHaveCount(before);

  // Opened again it has the saved values.
  await row.getByRole('button', { name: 'Actions for Weekly Revenue Report' }).click();
  await page.getByRole('menuitem', { name: 'Edit Schedule' }).click();
  await expect(dialog.getByLabel('Day of the month')).toHaveValue('15');
  await expect(dialog.getByLabel('Each run covers')).toHaveValue('last_month');
  await expect(dialog.getByLabel('Adam Admin')).toBeChecked();
  // Nobody left to send to: it cannot be saved.
  await dialog.getByLabel('Adam Admin').uncheck();
  await dialog
    .getByTestId('schedule-recipients')
    .getByRole('checkbox', { checked: true })
    .first()
    .uncheck();
  await expect(dialog.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});

test('The overview edits a schedule too, and a paused one stays paused', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(base);
  const list = page.getByTestId('scheduled');
  await list.getByRole('button', { name: 'Edit Quarterly Tax Report' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Schedule' });
  await expect(dialog.getByTestId('next-run')).toContainText('Paused. Once resumed:');
  await dialog.getByLabel('At', { exact: true }).fill('10:00');
  await dialog.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByText('Schedule updated.')).toBeVisible();
  const item = list.getByRole('listitem').filter({ hasText: 'Quarterly Tax Report' });
  await expect(item).toContainText('at 10:00 AM');
  await expect(item).toContainText('Off');
});
