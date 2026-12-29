import { expect, test } from '@playwright/test';

// Reports Review 3 row 05: the Schedule dialog disables who may not receive the report, with the
// reason, and explains the rule beside the typed addresses. Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

test('Send to: who may not receive a money report is disabled with the reason; an outside address is refused', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/revenue-summary`);
  await page.getByRole('button', { name: 'Schedule Report' }).click();
  const dialog = page.getByRole('dialog', { name: 'Schedule Report' });
  const to = dialog.getByTestId('schedule-recipients');
  await expect(to.getByTestId('recipient-rule')).toContainText('only active Owners and Admins');
  await expect(to.getByLabel('Adam Admin')).toBeEnabled();
  await expect(to.getByLabel(/Sam Staff \(Only Owners and Admins/)).toBeDisabled();
  await expect(to.getByLabel(/Dana Former \(Their account is not active\)/)).toBeDisabled();
  // An open invite is not a member yet.
  await expect(to).not.toContainText('Ivy Invited');
  await expect(to).toContainText('An address outside your firm is refused');

  // The restriction holds for a typed address too, and says what to check.
  const typed = to.getByLabel('Other email addresses (separated by commas)');
  const save = dialog.getByRole('button', { name: 'Schedule Report' });
  for (const address of ['cfo@example.test', 'sam@lvp.test']) {
    await typed.fill(address);
    await save.click();
    await expect(dialog.getByRole('alert')).toContainText('cannot receive this report');
  }
  await page.screenshot({ path: test.info().outputPath('recipients.png') });
  await typed.fill('');
  await to.getByLabel('Adam Admin').check();
  await save.click();
  await expect(page.getByText('Report scheduled.')).toBeVisible();
});

test('Send to: a report without money or team data can go to Staff, on a phone too', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`${base}/new-clients-month`);
  await page.getByRole('button', { name: 'Schedule Report' }).click();
  const dialog = page.getByRole('dialog', { name: 'Schedule Report' });
  await expect(dialog.getByTestId('recipient-rule')).toHaveText(
    'Only active members of your firm can receive reports.',
  );
  await expect(dialog.getByLabel('Sam Staff')).toBeEnabled();
  await expect(dialog.getByLabel(/Dana Former/)).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: test.info().outputPath('recipients-phone.png') });
});
