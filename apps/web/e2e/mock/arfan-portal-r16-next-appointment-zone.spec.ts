import { expect, test } from '@playwright/test';

// Client Portal Review 3 R16: the side card's Upcoming Appointment names its zones as Appointments
// does ("… Eastern firm / … Dhaka client"), not a bare time in the browser's zone. Mock mode,
// synthetic data only; the browser runs in Asia/Dhaka.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const taxes = `http://portal.localhost:${port}/lvp/taxes`;

test.use({ timezoneId: 'Asia/Dhaka' });

test('the next appointment shows the firm and client zones', async ({ page }) => {
  await page.goto(taxes);
  const next = page.getByTestId('next-appointment');
  await expect(next).toContainText(/ firm \/ .* Dhaka client$/, { timeout: 60_000 });
});
