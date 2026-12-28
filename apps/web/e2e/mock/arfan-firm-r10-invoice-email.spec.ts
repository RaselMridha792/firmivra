import { expect, test } from '@playwright/test';

// Client Portal Review 3 R10: Send to Client emails an issued invoice (Invoices Review 3 R08
// chooses it on the button) and a payment's receipt is emailed by default. A text is off, and says it isn't available
// until SMS is set up. Mock mode as the Owner, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/mock/arfan-screenshots/client-portal';

test('R10: Create Invoice says how it goes out, and the text is unavailable', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/invoices/new'));
  const options = page.getByRole('region', { name: 'Additional Settings' });
  // Invoices Review 3 R08: the button that sends the invoice emails it or not.
  await expect(options.getByTestId('channel-note')).toContainText('Send to Client emails it', {
    timeout: 60_000,
  });
  const text = options.getByLabel('Send text message to client');
  await expect(text).toBeDisabled();
  await expect(text).not.toBeChecked();
  await expect(options).toContainText("Text messages aren't available until SMS is set up.");
  await options.screenshot({ path: `${shots}/r10-invoice-email-on.png` });
});

test('R10: Automatic receipts is on for a firm that never changed it', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(app('/settings/payments'));
  await expect(page.getByRole('switch', { name: 'Automatic receipts' })).toBeChecked({
    timeout: 60_000,
  });
});
