import { expect, test } from '@playwright/test';

// R60, M23 (Messaging Review 2): the bell lists more than five notifications in an area that
// scrolls, with Mark All Read. Opening it marks nothing read (Dashboard Review 3 R02 replaces
// N2); Mark All Read clears every unread one and is off when nothing is unread. Mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test('M23: the bell scrolls past five notifications and has Mark All Read', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.goto(app('/'));
  await page.getByRole('button', { name: /^Notifications/ }).click({ timeout: 60_000 });
  const list = page.getByTestId('bell-list');
  await expect(list.getByTestId('bell-item').nth(5)).toBeVisible({ timeout: 30_000 });
  const scrolls = await list.evaluate((el) => el.scrollHeight > el.clientHeight);
  expect(scrolls).toBe(true);
  const markAll = page.getByRole('button', { name: 'Mark All Read' });
  await expect(markAll).toBeVisible();
  // Opening the list left the unread ones unread, so Mark All Read is on; it clears them, then
  // it is off.
  await expect(markAll).toBeEnabled();
  await markAll.click();
  // A choice closes the panel; opened again, nothing is unread and Mark All Read is off.
  const bell = page.getByRole('button', { name: /^Notifications/ });
  await expect(bell).toHaveAccessibleName('Notifications', { timeout: 30_000 });
  await bell.click();
  await expect(markAll).toBeDisabled();
});
