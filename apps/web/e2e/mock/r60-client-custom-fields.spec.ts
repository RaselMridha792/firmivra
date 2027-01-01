import { expect, test } from '@playwright/test';

// R03 custom fields: the firm creates a profile field, edits it on a client, and sees its value.
// Mock mode uses synthetic client data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'test-results/r60-screenshots/custom-fields';

test('create a client field, edit the client profile, and show the saved value', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/clients/custom-fields'));
  await expect(page.getByRole('heading', { name: 'Client custom fields' })).toBeVisible({
    timeout: 60_000,
  });
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await expect(page.getByText('No custom fields yet.')).toBeVisible();
  await page.getByLabel('Field name').fill('Tax status');
  await page.getByLabel('Field key').fill('taxStatus');
  await page.getByLabel('Value type').selectOption('TEXT');
  await page.getByRole('button', { name: 'Add field' }).click();
  await expect(page.getByTestId('custom-field-list')).toContainText('Tax status');
  await page.screenshot({ path: `${shots}/manager.png`, fullPage: true });

  // Keep the mock API instance alive across the client-side route changes.
  await page.locator('main').getByRole('link', { name: 'Clients', exact: true }).click();
  await page.locator('main').getByRole('link', { name: 'Jamie Sample', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit details' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Edit details' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Jamie Sample' });
  await expect(dialog.getByLabel('Tax status')).toBeVisible();
  await dialog.getByLabel('Tax status').fill('Ready for filing');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText('Ready for filing', { exact: true })).toBeVisible();
  await page.screenshot({ path: `${shots}/client-profile.png`, fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: `${shots}/client-profile-mobile.png`, fullPage: true });
  await page.getByRole('button', { name: 'Edit details' }).click();
  await page
    .getByRole('dialog', { name: 'Edit Jamie Sample' })
    .getByRole('link', { name: 'Manage custom fields' })
    .click();
  await expect(page.getByRole('heading', { name: 'Client custom fields' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: `${shots}/manager-mobile.png`, fullPage: true });
});
