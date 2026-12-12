import { expect, test } from '@playwright/test';

// Payroll Review 3 Flow-N3 (lead, Dec 12), mock mode: the firm asks the client to confirm a run's
// pay period, and the client answers in the portal's Business tab, once.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const portal = `http://portal.localhost:${port}`;
/** Green Leaf Café's run 9, in progress (as r56-payroll.spec.ts). */
const RUN = '0199c0f0-9d00-7000-8000-000000000109';

test('N3 firm: not asked, then Ask the Client to Confirm shows Awaiting Response', async ({
  page,
}) => {
  await page.goto(`${app}/payroll/runs/${RUN}`);
  const card = page.getByTestId('client-confirmation');
  await expect(card).toContainText('Not asked yet');
  await card.getByTestId('ask-confirmation').click();
  await expect(card.getByTestId('confirmation-status')).toHaveText('Awaiting Response');
  await expect(card).toContainText('Asked');
  await expect(card.getByTestId('ask-confirmation')).toHaveCount(0);
});

test('N3 firm: the demo run has no client confirmation', async ({ page }) => {
  await page.goto(`${app}/payroll/runs/demo`);
  await expect(page.getByTestId('payroll-run')).toBeVisible();
  await expect(page.getByTestId('client-confirmation')).toHaveCount(0);
});

test('N3 portal: No Changes answers once, with who and when', async ({ page }) => {
  await page.goto(`${portal}/lvp/business`);
  const card = page.getByTestId('pay-period-confirmation');
  const awaiting = card.locator('[data-testid="pay-period"][data-status="AWAITING"]').first();
  await expect(awaiting.getByTestId('pay-period-state')).toHaveText('Awaiting your response');
  await awaiting.getByTestId('period-no-changes').click();
  const answered = card.getByTestId('pay-period').first();
  await expect(answered.getByTestId('pay-period-state')).toContainText('No changes');
  await expect(answered.getByTestId('pay-period-state')).toContainText('by Jordan Smith');
  await expect(answered.getByTestId('period-no-changes')).toHaveCount(0);
});

test('N3 portal: Submit Changes needs what changed, then shows it', async ({ page }) => {
  await page.goto(`${portal}/lvp/business`);
  const card = page.getByTestId('pay-period-confirmation');
  const awaiting = card.locator('[data-testid="pay-period"][data-status="AWAITING"]').first();
  await awaiting.getByTestId('period-submit-changes').click();
  const send = awaiting.getByRole('button', { name: 'Send Changes' });
  await expect(send).toBeDisabled();
  await awaiting.getByLabel('What changed this pay period?').fill('New hire: Sam starts Monday.');
  await send.click();
  const answered = card.getByTestId('pay-period').first();
  await expect(answered.getByTestId('pay-period-state')).toContainText('Changes submitted');
  await expect(answered).toContainText('New hire: Sam starts Monday.');
});
