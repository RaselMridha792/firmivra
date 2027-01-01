import { expect, test } from '@playwright/test';

// Clients Review 3 R01: once the mail service's event arrives, a form's Communication and History
// say the resent email was delivered, or that it bounced and why (a short reason, never the
// provider's text). In the mock, Selma Shields' form (the fourth) has a delivered Resend and a
// bounced reminder. Mock mode as the Owner. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const form = (n: number, tab = '') =>
  `http://app.localhost:${port}/intake-forms/0199c0d0-0a00-7000-8000-${String(n).padStart(12, '0')}${tab}`;
const shots = 'e2e/screenshots/nahid-clients-r01';

test.describe.configure({ timeout: 180_000 });

test('Communication and History say delivered or bounced', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(form(4, '/communication'));
  const card = page.getByTestId('communication');
  await expect(card).toContainText('Form resent: the email was delivered', { timeout: 60_000 });
  await expect(card).toContainText(
    'Reminder email bounced: the mailbox did not take it (it may be full or unavailable)',
  );
  // Newest first: the bounce, then the delivered Resend, then the first send.
  const titles = await card.getByRole('listitem').allInnerTexts();
  expect(titles.findIndex((t) => t.includes('bounced'))).toBeLessThan(
    titles.findIndex((t) => t.includes('delivered')),
  );
  await page.screenshot({ path: `${shots}/communication-1440.png`, fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card).toContainText('Reminder email bounced');
  await page.screenshot({ path: `${shots}/communication-390.png`, fullPage: true });
});
