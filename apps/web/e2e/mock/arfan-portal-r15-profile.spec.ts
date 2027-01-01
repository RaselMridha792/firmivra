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
  // R15c: the reset is a 6-digit code by email, never a link.
  await expect(
    page.getByText("We'll email a 6-digit code to your sign-in email.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByText('secure link', { exact: false })).toHaveCount(0);
  // The password text promises no current-password field (the closed Change Email window, which
  // does ask for it, is not on screen).
  await expect(page.getByText('Enter your current password').filter({ visible: true })).toHaveCount(
    0,
  );
});

test('R15c: Update Password starts the code with the sign-in email filled in, and the reset page lists the rules', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/profile'));
  const line = page.locator('p', { hasText: 'Sign-in email:' });
  await expect(line).toBeVisible({ timeout: 60_000 });
  const email = ((await line.textContent()) ?? '').replace('Sign-in email:', '').trim();
  expect(email).toContain('@');
  await page.getByRole('link', { name: 'Update Password' }).click();
  await expect(page).toHaveURL(portal('/lvp/forgot-password'), { timeout: 60_000 });
  await expect(page.getByLabel('Email Address')).toHaveValue(email);
  await page.getByRole('button', { name: 'Send Reset Code' }).click();
  await expect(page).toHaveURL(portal('/lvp/reset-password'), { timeout: 60_000 });
  const rules = page.getByRole('list', { name: 'Password rules' });
  await expect(rules).toContainText('At least 15 characters, not yet');
  await expect(rules).toContainText('No space at the start or end, not yet');
  await page.getByLabel('New Password', { exact: true }).fill('Sample-pass-2026');
  await expect(rules).not.toContainText('not yet');
  await page.getByLabel('New Password', { exact: true }).fill('short ');
  await expect(rules).toContainText('At least 15 characters, not yet');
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

// R15: each card has its own Save, which sends only that card's fields.
test('Additional Information saves on its own and leaves Account Information unsaved', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/profile'));
  const account = page.getByTestId('account-form');
  const additional = page.getByTestId('additional-form');
  await expect(account.getByLabel('Phone Number')).toBeVisible({ timeout: 60_000 });

  await account.getByLabel('Phone Number').fill('+14045550177');
  await additional.getByLabel('Notes (optional)').fill('Please call after 5 PM.');
  await expect(account.getByText('You have changes that are not saved.')).toBeVisible();
  await expect(additional.getByText('You have changes that are not saved.')).toBeVisible();

  await additional.getByRole('button', { name: 'Save Additional Information' }).click();
  await expect(additional.getByText('Your changes were saved.')).toBeVisible();
  // The phone was not sent: it is still typed and still unsaved.
  await expect(account.getByLabel('Phone Number')).toHaveValue('+14045550177');
  await expect(account.getByText('You have changes that are not saved.')).toBeVisible();

  await account.getByRole('button', { name: 'Save Changes' }).click();
  await expect(account.getByText('Your changes were saved.')).toBeVisible();
  await expect(additional.getByLabel('Notes (optional)')).toHaveValue('Please call after 5 PM.');
});

test('Save with nothing changed says so, and the sign-in email says why it is locked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/profile'));
  const account = page.getByTestId('account-form');
  await expect(account.getByRole('button', { name: 'Save Changes' })).toBeVisible({
    timeout: 60_000,
  });
  await account.getByRole('button', { name: 'Save Changes' }).click();
  await expect(account.getByText('No changes to save.')).toBeVisible();
  await expect(account.getByLabel('Email Address')).toBeDisabled();
  await expect(account.getByText('The email you sign in with.', { exact: false })).toBeVisible();
});

test('leaving with a change not saved asks first; Stay keeps it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/profile'));
  const city = page.getByTestId('account-form').getByLabel('City');
  await expect(city).toBeVisible({ timeout: 60_000 });
  await city.fill('Sampleville');

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click();
  const ask = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Stay on this page' }).click();
  await expect(page).toHaveURL(/\/lvp\/profile$/);
  await expect(city).toHaveValue('Sampleville');

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click();
  await ask.getByRole('button', { name: 'Leave without saving' }).click();
  await expect(page).toHaveURL(/\/lvp\/home$/);
});

test('both Save buttons are reachable at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal('/lvp/profile'));
  for (const name of ['Save Changes', 'Save Additional Information']) {
    const button = page.getByRole('button', { name });
    await button.scrollIntoViewIfNeeded({ timeout: 60_000 });
    await expect(button).toBeInViewport();
  }
});
