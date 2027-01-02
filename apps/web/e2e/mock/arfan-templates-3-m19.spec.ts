import { expect, test } from '@playwright/test';

// Templates Review 3 M19 in mock mode (playwright.mock.config.ts, as an Owner): the dashboard's
// shortcuts to the central library. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}`;

test('the dashboard opens the library, the favorites and a new template', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(base);
  const shortcuts = page.getByTestId('template-shortcuts');
  await expect(shortcuts.getByRole('link')).toHaveText(
    ['Open Templates', 'My Favorites', 'Create a Template'],
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('quick-action')).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shortcuts.getByRole('link', { name: 'My Favorites' }).click();
  await expect(page).toHaveURL(/\/templates\?view=favorites/);
  await expect(page.getByRole('button', { name: 'Back to Dashboard' })).toBeVisible({
    timeout: 60_000,
  });
});

test('M20: Settings opens what templates take from it', async ({ page }) => {
  await page.goto(`${base}/settings/forms-documents`);
  const card = page.getByTestId('forms-templates');
  await expect(card.getByRole('link', { name: 'Branding' })).toHaveAttribute(
    'href',
    /\/settings\/branding/,
    { timeout: 60_000 },
  );
  await expect(card.getByRole('link', { name: 'Email Sender & Footer' })).toBeVisible();
  await card.getByRole('link', { name: 'Staff Access' }).click();
  await expect(page).toHaveURL(/\/settings\/users/);
});
