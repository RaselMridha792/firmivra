import { expect, test } from '@playwright/test';

// Reports Review 3 row 17: a custom interval such as every two weeks, for Owners and Admins only.
// Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

test('An Owner schedules a report every two weeks, and changes it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/new-clients-month`);
  await page.getByRole('button', { name: 'Schedule Report' }).click();
  const dialog = page.getByRole('dialog', { name: 'Schedule Report' });
  await dialog.getByLabel('Schedule name').fill('Two week clients');
  await dialog.getByLabel('How often').selectOption('CUSTOM');
  await expect(dialog.getByLabel('Every', { exact: true })).toHaveValue('2');
  await expect(dialog.getByLabel('Days, weeks or months')).toHaveValue('WEEK');
  await expect(dialog.getByLabel('On', { exact: true })).toHaveCount(0);
  await dialog.getByLabel('Adam Admin').check();

  // A Monday far ahead: the first run is that date itself.
  await dialog.getByLabel('First date').fill('2099-01-05');
  const next = dialog.getByTestId('next-run');
  await expect(next).toContainText('Mon, Jan 5, 2099, 8:00 AM');
  const save = dialog.getByRole('button', { name: 'Schedule Report' });
  // Out of range: it says what to fix and cannot be saved.
  await dialog.getByLabel('Every', { exact: true }).fill('60');
  await expect(next).toHaveText('Choose a number from 1 to 52.');
  await expect(save).toBeDisabled();
  await dialog.getByLabel('Every', { exact: true }).fill('2');
  await page.screenshot({ path: test.info().outputPath('custom-schedule.png') });
  await save.click();
  await expect(page.getByText('Report scheduled.')).toBeVisible();

  // In the library, reached without a reload, it says how often it runs and opens as it was saved.
  await page
    .getByRole('link', { name: /^Reports/ })
    .first()
    .click();
  await page
    .getByTestId('scheduled')
    .getByRole('link', { name: /View all/i })
    .click();
  const row = page
    .getByRole('table', { name: 'Scheduled reports' })
    .getByRole('row')
    .filter({ hasText: 'Two week clients' });
  await expect(row).toContainText('Every 2 weeks on Monday at 8:00 AM');
  await row.getByRole('button', { name: 'Actions for Two week clients' }).click();
  await page.getByRole('menuitem', { name: 'Edit Schedule' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit Schedule' });
  await expect(edit.getByLabel('How often')).toHaveValue('CUSTOM');
  await expect(edit.getByLabel('First date')).toHaveValue('2099-01-05');
  await edit.getByLabel('Every', { exact: true }).fill('1');
  await edit.getByLabel('Days, weeks or months').selectOption('MONTH');
  await edit.getByLabel('First date').fill('2099-01-31');
  await edit.getByRole('button', { name: 'Save Changes' }).click();
  await expect(row).toContainText('Every month on the 31st at 8:00 AM');
});

test('Staff are not offered a custom interval; the form fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`${base}/new-clients-month`);
  const open = page.getByRole('button', { name: 'Schedule Report' });
  await open.click();
  const often = page.getByLabel('How often');
  await often.selectOption('CUSTOM');
  await expect(page.getByLabel('First date')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: test.info().outputPath('custom-schedule-phone.png') });

  await page.evaluate(() => {
    window.sessionStorage.setItem('fv-mock-role', 'STAFF');
    window.sessionStorage.setItem('firmivra-mock:reports-rights', 'on');
  });
  await page.reload();
  await open.click();
  await expect(often.locator('option')).toHaveText([
    'Daily',
    'Weekly',
    'Monthly',
    'Quarterly',
    'Annually',
  ]);
});
