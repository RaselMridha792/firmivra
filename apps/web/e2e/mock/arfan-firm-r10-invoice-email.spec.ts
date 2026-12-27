import { expect, test } from '@playwright/test';

// Client Portal Review 3 R10: a new invoice is emailed to the client when it is issued and a
// payment's receipt is emailed, both on by default. A text is off, and says it isn't available
// until SMS is set up. Mock mode as the Owner, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/mock/arfan-screenshots/client-portal';

test('R10: Create Invoice starts with the email on and the text unavailable', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/invoices/new'));
  const options = page.getByRole('region', { name: 'Additional Settings' });
  const email = options.getByLabel('Send email notification to client');
  await expect(email).toBeChecked({ timeout: 60_000 });
  const text = options.getByLabel('Send text message to client');
  await expect(text).toBeDisabled();
  await expect(text).not.toBeChecked();
  await expect(options).toContainText("Text messages aren't available until SMS is set up.");
  await options.screenshot({ path: `${shots}/r10-invoice-email-on.png` });

  // The firm can still leave the email out of one invoice.
  await email.uncheck();
  await expect(options).toContainText("No email: the invoice opens in the client's portal only.");
});

test('R10: Automatic receipts is on for a firm that never changed it', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(app('/settings/payments'));
  await expect(page.getByRole('switch', { name: 'Automatic receipts' })).toBeChecked({
    timeout: 60_000,
  });
});
