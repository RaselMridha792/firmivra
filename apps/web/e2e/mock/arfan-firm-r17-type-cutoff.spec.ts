import { expect, test } from '@playwright/test';

// Client Portal Review 3, R17: a firm sets, per appointment type, how late clients may reschedule
// and how far ahead the new time must be. Canceling has no cutoff. Mock mode as the Owner,
// synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/mock/arfan-screenshots/client-portal';

test('R17: each type lists its reschedule rule, and Edit sets it', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/calendar/types'));
  const list = page.getByTestId('types-list');
  const row = list.getByRole('row').filter({ hasText: 'Tax consultation' });
  await expect(row).toContainText('The start', { timeout: 60_000 });
  await expect(list.getByRole('columnheader', { name: 'Reschedule Until' })).toBeVisible();

  const open = async () => {
    await row.getByRole('button', { name: /^Actions for / }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
  };
  await open();
  const edit = page.getByRole('dialog', { name: 'Edit Tax consultation' });
  const until = edit.getByLabel('Reschedule until (hours before the start)');
  const notice = edit.getByLabel('Reschedule notice (hours from now)');
  await expect(until).toHaveValue('0');
  await expect(notice).toHaveValue('0');
  await expect(edit.getByTestId('type-change-window')).toContainText(
    'Clients can always cancel until the appointment starts.',
  );
  await expect(edit.getByLabel(/cancel/i)).toHaveCount(0);

  // Out of range or empty is refused in place.
  for (const bad of ['721', '']) {
    await until.fill(bad);
    await edit.getByRole('button', { name: 'Save Changes' }).click();
    await expect(edit.getByRole('alert')).toHaveText(
      'Enter the reschedule hours as whole numbers from 0 to 720.',
    );
  }
  await until.fill('24');
  await notice.fill('48');
  await expect(edit.getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: `${shots}/r17-type-reschedule-rule.png` });
  await edit.getByRole('button', { name: 'Save Changes' }).click();
  await expect(edit).toHaveCount(0);
  await expect(row).toContainText('24 h before, 48 h notice');
  await page.screenshot({ path: `${shots}/r17-type-list.png` });
  await open();
  await expect(until).toHaveValue('24');
  await expect(notice).toHaveValue('48');
});
