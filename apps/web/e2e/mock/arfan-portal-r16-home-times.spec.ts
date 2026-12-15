import { expect, test } from '@playwright/test';

// Client Portal Review 3, R16: Home shows the next appointment in the time zone the client chose
// on Appointments, as Appointments does, not in the device's own zone. Mock mode, synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test.use({ timezoneId: 'Asia/Dhaka' });

test('R16: Home names the zone the client chose, not the device zone', async ({ page }) => {
  await page.addInitScript(() =>
    window.localStorage.setItem('firmivra_portal_tz_lvp', 'America/New_York'),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/home'));
  const card = page.getByTestId('home-appointments');
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card.getByText('Loading').first()).toHaveCount(0, { timeout: 60_000 });
  const text = await card.innerText();
  if (!text.includes('Next:')) test.skip(true, 'The mock has no upcoming appointment.');
  // The firm's zone is Eastern and so is the client's choice: one Eastern time, no device zone.
  expect(text).toMatch(/\b(EST|EDT)\b/);
  expect(text).not.toMatch(/Dhaka|GMT\+6/);
});
