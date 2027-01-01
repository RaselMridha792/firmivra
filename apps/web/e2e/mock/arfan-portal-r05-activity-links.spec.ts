import { expect, test } from '@playwright/test';

// Client Portal Review 3, R05: activity opens the exact record. A service's notice opens My
// Services on that service, a note's reminder the Notes card, an announcement's notice that
// announcement (marked). Mock mode (mocks/notifications.ts, mocks/my-announcements.ts).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const notice = (page: import('@playwright/test').Page, title: string) =>
  page.getByRole('button', { name: new RegExp(`^${title}`) });

test('R05: a service notice opens My Services on that service', async ({ page }) => {
  await page.goto(portal('/lvp/notifications'));
  await notice(page, 'Service update').click({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/lvp\/services\?service=[0-9a-f-]{36}$/, { timeout: 60_000 });
  const id = new URL(page.url()).searchParams.get('service')!;
  await expect(page.locator(`#service-${id}`)).toHaveAttribute('aria-current', 'true', {
    timeout: 60_000,
  });
});

test("R05: a note's reminder opens the Notes card, marked", async ({ page }) => {
  await page.goto(portal('/lvp/notifications'));
  await notice(page, 'Note reminder').click({ timeout: 60_000 });
  await expect(page).toHaveURL(portal('/lvp/messages#notes'), { timeout: 60_000 });
  const notes = page.locator('#notes');
  await expect(notes).toHaveAttribute('aria-current', 'true', { timeout: 60_000 });
  await expect(notes).toBeInViewport();
});

test("R05: an announcement's link opens on that announcement", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal('/lvp/announcements?announcement=01a14ebc-7954-75a4-be30-0ba529ae3a01'));
  const marked = page.locator('[aria-current="true"]', { hasText: 'Extended Office Hours' });
  await expect(marked).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[aria-current="true"]')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
