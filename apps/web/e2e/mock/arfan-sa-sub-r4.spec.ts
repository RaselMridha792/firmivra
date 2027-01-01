import { expect, test } from '@playwright/test';

// SA-SUB-R4 (Q34): a Past Due subscription's Billing tab, mock mode. Amount due, the failed
// payment, the attempt of four (SA-BIL-A2a's policy), the next retry, the grace end and a link to
// the failed invoice. Fixture: Example Maple Ledger, Past Due after one failed attempt.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const admin = (path: string) => `http://admin.localhost:${port}${path}`;

test('Past Due shows the attempt of four, next retry, grace end and the failed invoice', async ({
  page,
}) => {
  await page.goto(admin('/subscriptions'));
  await page
    .getByRole('row', { name: /Example Maple Ledger/ })
    .getByTestId('open-subscription')
    .click();
  await page.getByRole('tab', { name: 'Billing' }).click();

  await expect(page.getByTestId('amount-due')).not.toHaveText('$0.00');
  const callout = page.getByText(/^Payment failed [A-Z][a-z]{2} \d{1,2}, \d{4}$/).locator('..');
  await expect(callout).toContainText('attempt 1 of 4');
  await expect(callout).toContainText(/next retry [A-Z][a-z]{2} \d{1,2}, \d{4}/);
  await expect(callout).toContainText(/grace period (ends|ended) [A-Z][a-z]{2} \d{1,2}, \d{4}/);
  await expect(callout).toContainText('Processor: Card declined');
  const link = page.getByRole('link', { name: /^View invoice INV-/ });
  await expect(link).toHaveAttribute('href', /^\/billing\/invoices\/[0-9a-f-]+$/);
  await expect(page.getByText('Contact the firm.')).toHaveCount(0);
});
