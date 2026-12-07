// Client Portal Review 3 R15: My Profile's State is a list of the states, City, State and ZIP keep
// their whole value, and Login & Security says what Update Password does and the real rules.
// Mock mode, as the client. Synthetic data.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('State is a list of the states; City and ZIP are not cut off', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/profile'));
  const state = page.getByLabel('State');
  await expect(state).toBeVisible({ timeout: 60_000 });
  expect(await state.evaluate((el) => el.tagName)).toBe('SELECT');
  // The 50 states and DC, plus "Select a state".
  expect(await state.locator('option').count()).toBeGreaterThanOrEqual(52);
  await state.selectOption('GA');
  await expect(state).toHaveValue('GA');

  const city = page.getByLabel('City');
  await city.fill('Lawrenceville');
  const zip = page.getByLabel('ZIP Code');
  await zip.fill('30046');
  for (const input of [city, zip]) {
    const fits = await input.evaluate(
      (el) => (el as HTMLInputElement).scrollWidth <= el.clientWidth,
    );
    expect(fits).toBe(true);
  }
});

test('Login & Security states the reset email and the password rules', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/profile'));
  await expect(page.getByText('At least 15 characters')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('No space at the start or end')).toBeVisible();
  await expect(page.getByText("We'll email you a secure link.", { exact: false })).toBeVisible();
  await expect(page.getByText('Enter your current password')).toHaveCount(0);
});

test('My Profile has no sideways scroll at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal('/lvp/profile'));
  await expect(page.getByLabel('State')).toBeVisible({ timeout: 60_000 });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});
