import { expect, test } from '@playwright/test';

// Client Portal Review 3, R03 (public links): the "signed in" banner on a shared form can be put
// away to fill the form there (a firm's embed hides it: checked by hand, as the CSP keeps a test
// page from framing it), and a new form is named for its service. Mock mode, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const SHARE = '/lvp/start/0199c0d00f0070008000000000000002mockshare00';

test('R03: Fill It Here puts the signed-in banner away', async ({ page }) => {
  await page.goto(portal(SHARE));
  const banner = page.getByTestId('share-signed-in');
  await expect(banner).toBeVisible({ timeout: 60_000 });
  await banner.getByRole('button', { name: 'Fill It Here' }).click();
  await expect(banner).toHaveCount(0);
  // The form itself is still there to fill.
  await expect(page.getByTestId('intake-page')).toBeVisible();
});

test('R03: a new form is named for its service, not "Untitled"', async ({ page }) => {
  test.setTimeout(180_000);
  const app = `http://app.localhost:${port}`;
  await page.goto(`${app}/intake-forms`);
  await page.getByRole('button', { name: 'Create Intake Form', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Create Intake Form' });
  const service = dialog.getByLabel('Service');
  const option = service.locator('option').nth(1);
  await expect(option).toBeAttached({ timeout: 60_000 });
  // The option also names the category in brackets; the form takes the service's own name.
  const name = ((await option.textContent()) ?? '').trim().replace(/ \([^)]*\)$/, '');
  await service.selectOption((await option.getAttribute('value')) ?? '');
  await dialog.getByRole('button', { name: 'Create Intake Form', exact: true }).click();
  await expect(page).toHaveURL(/\/intake-forms\/builder\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await expect(page.getByLabel('Form Name *')).toHaveValue(`${name} Intake Form`, {
    timeout: 60_000,
  });
});
