import { expect, test } from '@playwright/test';

// A member in another time zone: scheduled reports and communications show and take the firm's own
// wall clock (America/New_York in the mock), never the browser's. Synthetic data, mock mode.
test.use({ timezoneId: 'Asia/Dhaka' });
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}`;

test('Reports: the next run and the run history are in the firm’s time zone', async ({ page }) => {
  await page.goto(`${base}/reports/library?tab=scheduled`);
  const row = page.getByRole('row').filter({ hasText: 'Weekly Revenue Report' });
  await expect(row).toContainText(/\d:\d\d [AP]M E[SD]T/);
  const next = /[A-Z][a-z]{2} \d+, \d{4}, \d+:\d\d [AP]M E[SD]T/.exec(await row.innerText())![0];
  await page.getByRole('button', { name: 'Actions for Weekly Revenue Report' }).click();
  await page.getByRole('menuitem', { name: 'Run History' }).click();
  const runs = page
    .getByRole('dialog', { name: 'Run History' })
    .getByRole('list', { name: 'Runs' });
  await expect(runs.locator(':scope > li').first()).toContainText(next);
  await expect(runs).not.toContainText('GMT+6');
});

test('Communications: Reschedule takes the firm’s wall clock', async ({ page }) => {
  await page.goto(`${base}/communications?tab=scheduled`);
  await page
    .getByTestId('comm-list')
    .getByRole('button', { name: /^Actions for/ })
    .first()
    .click();
  await page.getByRole('menuitem', { name: 'Reschedule' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reschedule' });
  await expect(dialog).toContainText("In your firm's time zone (America/New York).");
  const field = dialog.getByLabel('New send time');
  await expect(field).not.toHaveValue('');
  // 2:30 AM does not exist on the day the clocks go forward.
  await field.fill('2027-03-14T02:30');
  await expect(dialog.getByText('This time does not exist on that day')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Reschedule', exact: true })).toBeDisabled();
  await field.fill('2027-03-15T09:00');
  await dialog.getByRole('button', { name: 'Reschedule', exact: true }).click();
  await expect(page.getByText('Rescheduled.')).toBeVisible();
  await expect(page.getByTestId('comm-list')).toContainText('Mar 15, 2027, 9:00 AM EDT');
});
