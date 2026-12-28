import { expect, type Page, test } from '@playwright/test';

// Invoices Review 3 R17-R19: firm-side days are the firm's, whatever the computer is set to. The
// computer is in Dhaka at 02:30 on Dec 27, when the New York firm's day is still Dec 26: Client
// Statement, All Payments and Record Payment default to the firm's Dec 26 (never the computer's Dec
// 27, not even before the data loads), and the statement prints that range. Mock mode, as the
// firm's Owner (the mock firm is in America/New_York). Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 180_000 });
test.use({ timezoneId: 'Asia/Dhaka' });

const FIRM_DAY = '2026-12-26';
const DEVICE_DAY = '2026-12-27';

async function atDhakaNight(page: Page) {
  // 20:30 UTC: 02:30 on Dec 27 in Dhaka, 15:30 on Dec 26 in New York.
  await page.clock.setFixedTime(new Date('2026-12-26T20:30:00Z'));
  // Every value the date fields ever hold, from the first paint on.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { seenDays: string[] }).seenDays = seen;
    const look = () => {
      for (const input of document.querySelectorAll<HTMLInputElement>('input[type="date"]'))
        if (input.value && !seen.includes(input.value)) seen.push(input.value);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}
const seenDays = (page: Page) =>
  page.evaluate(() => (window as unknown as { seenDays: string[] }).seenDays);

test('the computer is a day ahead: Client Statement and its print use the firm day', async ({
  page,
}) => {
  await atDhakaNight(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices/statement'));
  const to = page.getByLabel('To', { exact: true });
  await expect(to).toHaveValue(FIRM_DAY, { timeout: 60_000 });
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('2026-01-01');
  await page.getByLabel('Client', { exact: true }).selectOption({ label: 'Jamie Sample' });
  await expect(page.getByRole('table', { name: 'Statement invoices' })).toBeVisible();
  // Days not chosen stay out of the address, so they follow the firm's today.
  expect(page.url()).not.toContain('to=');
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByTestId('statement-print-header')).toContainText(
    '01/01/2026 – 12/26/2026 · Printed 12/26/2026',
  );
  expect(await seenDays(page)).not.toContain(DEVICE_DAY);
});

test('the computer is a day ahead: All Payments and Record Payment use the firm day', async ({
  page,
}) => {
  await atDhakaNight(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices/payments'));
  await expect(page.getByTestId('page-title')).toHaveText('All Payments', { timeout: 60_000 });
  await expect(page.getByLabel('To', { exact: true })).toHaveValue(FIRM_DAY);
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('2026-01-01');
  await expect(page.getByTestId('received')).not.toContainText('—', { timeout: 60_000 });
  expect(page.url()).not.toContain('end=');

  await page.getByTestId('all-payments').getByRole('link', { name: 'Record Payment' }).click();
  await expect(page.getByLabel('Payment Date *')).toHaveValue(FIRM_DAY, { timeout: 60_000 });
  expect(await seenDays(page)).not.toContain(DEVICE_DAY);
});
