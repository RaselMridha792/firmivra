// Payroll Review 3, Employer mode with N3 and N8: an authorized internal contact confirms the pay
// period on the run itself, and a payroll report is published to the company's own team only.
// Mock mode, Green Leaf Café. The mock keeps the mode in memory, so each test sets Employer mode in
// Payroll Settings and then moves on by clicking, never by a new page load.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/payroll`;
const OPEN = '0199c0f0-9d00-7000-8000-000000000109';

async function employerGreenLeaf(page: Page) {
  await page.goto(base);
  await page.getByRole('button', { name: 'Payroll Settings' }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByTestId('payroll-mode')
    .getByRole('radio', { name: /^Employer: our own payroll across locations/ })
    .check();
  await dialog.getByRole('button', { name: 'Save Settings' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('payroll-mode-line')).toContainText('Employer mode');
  await page.getByTestId('client-link').filter({ hasText: 'Green Leaf' }).first().click();
  await expect(page.getByTestId('legal-employer-badge')).toBeVisible();
}

test('N3 in Employer mode: the team confirms the pay period on the run, once', async ({ page }) => {
  await employerGreenLeaf(page);
  await page.getByRole('tab', { name: 'Payroll Runs' }).click();
  await page.locator(`a[href$="/payroll/runs/${OPEN}"]`).first().click();
  const card = page.getByTestId('client-confirmation');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Pay-Period Confirmation (internal)');
  await expect(card.getByTestId('ask-confirmation')).toHaveCount(0);
  await card.getByTestId('internal-no-changes').click();
  await expect(card.getByTestId('confirmation-status')).toHaveText('No Changes');
  await expect(card.getByTestId('confirmation-answered')).toContainText('(internal)');
  // Final: no second answer.
  await expect(card.getByTestId('internal-confirmation')).toHaveCount(0);
});

test('N8 in Employer mode: a report is published to the team only, never a client portal', async ({
  page,
}) => {
  await employerGreenLeaf(page);
  await page.getByRole('link', { name: 'View Details' }).click();
  await expect(page.getByTestId('run-summary')).toBeVisible();
  await page.getByTestId('generate-payroll-report').click();
  await expect(page.getByText(/Payroll report generated as a draft \(v\d+\)/)).toBeVisible();
  await page.getByTestId('open-reports').click();
  const reports = page.getByTestId('tab-reports');
  const row = reports.getByRole('row').filter({ hasText: 'Generated' }).first();
  await expect(row.getByTestId('report-publish')).toHaveText('Publish Report to Team');
  await row.getByTestId('report-publish').click();
  await expect(page.getByTestId('publish-internal-only')).toContainText(
    'not put in any client portal and no email is sent',
  );
  await page.getByTestId('confirm-publish-report').click();
  await expect(page.getByTestId('report-notice')).toHaveText(
    'Report published to your team. Nothing went to a client portal or inbox.',
  );
  await expect(row.getByTestId('report-status')).toContainText('Published');
});
