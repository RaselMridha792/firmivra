import { expect, test } from '@playwright/test';

// Client Portal Review 3, R16: Recent Activity's times are in the zone the client chose on
// Appointments, as Home's appointment card is (#1894), and name that zone. Mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test.use({ timezoneId: 'Asia/Dhaka' });

test('R16: Recent Activity times are in the chosen zone, named', async ({ page }) => {
  await page.addInitScript(() =>
    window.localStorage.setItem('firmivra_portal_tz_lvp', 'America/New_York'),
  );
  await page.goto(portal('/lvp/documents'));
  const recent = page.getByRole('list', { name: 'Recent activity' });
  await expect(recent.getByRole('listitem')).toHaveCount(5, { timeout: 60_000 });
  const text = await recent.innerText();
  expect(text).toMatch(/\d{1,2}:\d{2} [AP]M (EST|EDT)/);
  expect(text).not.toMatch(/GMT\+6/);
});

test('R16: Recent Activity fits a phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal('/lvp/documents'));
  const recent = page.getByRole('list', { name: 'Recent activity' });
  await expect(recent.getByRole('listitem')).toHaveCount(5, { timeout: 60_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
