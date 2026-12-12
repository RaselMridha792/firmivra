import { expect, test } from '@playwright/test';

// Payroll Review 3, two faults the Dec 12 dev run found (lead, Dec 13), checked in mock mode:
// the Reports tab scrolled sideways at 390 px, and a client whose portal has no Business page (an
// individual) never saw the pay periods the firm asked it to confirm.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const portal = `http://portal.localhost:${port}`;
/** Green Leaf Café's latest completed run (provider-confirmed), as lead-payroll-n8.spec.ts. */
const COMPLETED = '0199c0f0-9d00-7000-8000-000000000108';

test('Reports with a file fits a 390 px screen: no sideways scroll', async ({ page }) => {
  // A report with its file (View and Download) on the table: generate one from the completed run,
  // then go to Reports client-side (the mock keeps it in memory).
  await page.goto(`${app}/payroll/runs/${COMPLETED}`);
  await page.getByTestId('generate-payroll-report').click();
  await expect(page.getByText(/Payroll report generated as a draft \(v\d+\)/)).toBeVisible();
  await page.getByTestId('open-reports').click();
  const reports = page.getByTestId('tab-reports');
  await expect(reports.getByTestId('report-file-name').first()).toBeAttached();
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(reports).toBeVisible();
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over, `Reports scrolls sideways by ${over}px at 390 px`).toBeLessThanOrEqual(1);
});

test('portal Home shows the pay periods to confirm and answers one in place, for any client', async ({
  page,
}) => {
  await page.goto(`${portal}/lvp/home`);
  await expect(page.getByTestId('home-attention')).toBeVisible();
  // Right under Needs Your Attention (whose line for it is checked in attention.test.ts).
  const card = page.getByTestId('pay-period-confirmation');
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('id', 'pay-period-confirmation');
  const awaiting = card.locator('[data-testid="pay-period"][data-status="AWAITING"]').first();
  await expect(awaiting.getByTestId('pay-period-state')).toHaveText('Awaiting your response');
  await awaiting.getByTestId('period-no-changes').click();
  await expect(
    card.getByTestId('pay-period').first().getByTestId('pay-period-state'),
  ).toContainText('No changes');
});
