// Payroll Review 3 F06 (firmivra-team #92): date boundaries in the firm's time zone. Near the
// firm's midnight the viewer's computer can be on another day; the run's pay-date countdown counts
// from the firm's day (New York in the mock), never the computer's. Mock mode, as an Owner, on
// Green Leaf Café's payroll. The clock is fixed, so nothing depends on when the test runs.
import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const GREEN = '0199c0f0-9c00-7000-8000-000000000001';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Feb 19, 2027" as a UTC noon timestamp. */
function noonOf(text: string): number {
  const m = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/.exec(text.trim());
  if (!m) throw new Error(`not a date: ${text}`);
  return Date.UTC(Number(m[3]), MONTHS.indexOf(m[1]!), Number(m[2]), 12);
}

test.describe('in a browser already on the next day', () => {
  // 11:30 PM on Jan 31 in New York (the firm) is 1:30 PM on Feb 1 in Tokyo (the computer).
  test.use({ timezoneId: 'Asia/Tokyo' });

  test("F06: the pay date's countdown counts from the firm's day, not the computer's", async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date('2027-02-01T04:30:00Z'));
    await page.goto(`${app}/payroll/clients/${GREEN}?tab=overview`);
    await page.getByTestId('run-payroll').click();
    await expect(page).toHaveURL(/\/payroll\/runs\/[0-9a-f-]{36}/, { timeout: 60_000 });
    const box = page.getByTestId('run-paydate');
    const payDate = (await box.locator('p.font-semibold').textContent()) ?? '';
    // Whole days from Jan 31 (the firm's day) to the pay date.
    const days = Math.round((noonOf(payDate) - Date.UTC(2027, 0, 31, 12)) / 86_400_000);
    const expected = days === 0 ? 'Today' : days > 0 ? `In ${days} days` : `${-days} days past`;
    await expect(box.getByText(/^(Today|In \d+ days|\d+ days past)$/)).toHaveText(expected);
  });
});
