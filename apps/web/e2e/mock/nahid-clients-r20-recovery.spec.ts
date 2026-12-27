import { expect, test } from '@playwright/test';

// Clients Review 3 R20: a save that fails on the server keeps the draft. Edit details says what
// went wrong, stays open with every typed value, and Save changes again saves it. Mock mode as the
// Owner: the mock's `fv-mock-fail` makes the named call answer 500 as a failing API would.
// Jamie Sample is mock client 1, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/screenshots/nahid-clients-r20';

test.describe.configure({ timeout: 180_000 });

test('R20: a failed save keeps the typed changes, and Save changes again saves them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/clients'));
  await page.locator('main').getByRole('link', { name: 'Jamie Sample', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit details' })).toBeVisible({ timeout: 60_000 });
  // The profile part of the save fails (the contact part goes first and succeeds).
  await page.evaluate(() => window.sessionStorage.setItem('fv-mock-fail', 'clients.updateProfile'));

  await page.getByRole('button', { name: 'Edit details' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Jamie Sample' });
  await dialog.getByLabel('Preferred name').fill('Jay (sample)');
  await dialog.getByLabel('Referral source').fill('Neighbor (sample)');
  await dialog.getByRole('button', { name: 'Save changes' }).click();

  await expect(dialog.getByRole('alert')).toContainText(
    'Something went wrong on our side. Try again in a moment.',
  );
  await expect(dialog.getByRole('alert')).toContainText(
    'Your changes are still here; Save changes tries again.',
  );
  // Nothing typed is lost.
  await expect(dialog.getByLabel('Preferred name')).toHaveValue('Jay (sample)');
  await expect(dialog.getByLabel('Referral source')).toHaveValue('Neighbor (sample)');
  await page.screenshot({ path: `${shots}/save-failed-draft-kept.png` });

  // The service is back: the same Save changes saves the draft.
  await page.evaluate(() => window.sessionStorage.removeItem('fv-mock-fail'));
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  const overview = page.getByTestId('client-overview');
  await expect(overview).toContainText('Jay (sample)');
  await page.screenshot({ path: `${shots}/saved-on-retry.png` });
});
