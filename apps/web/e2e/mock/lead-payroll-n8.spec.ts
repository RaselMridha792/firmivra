// Payroll Review 3 Flow-N8: "Generate Payroll Report" on a completed, provider-confirmed run makes
// a Draft report staff can view and export; "Publish Report to Client" (after a dialog saying
// exactly what the client gets) makes it Published, once. Mock mode, Green Leaf Café.
import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/payroll`;
// Green Leaf Café's latest completed run (provider-confirmed), and its open run.
const COMPLETED = '0199c0f0-9d00-7000-8000-000000000108';
const OPEN = '0199c0f0-9d00-7000-8000-000000000109';

test('N8: an open run cannot generate a report, and says why', async ({ page }) => {
  await page.goto(`${base}/runs/${OPEN}`);
  await expect(page.getByTestId('run-summary')).toBeVisible();
  const generate = page.getByTestId('generate-payroll-report');
  await expect(generate).toBeDisabled();
  await expect(page.locator('#generate-report-note')).toHaveText(
    'Available once the run is completed.',
  );
});

test('N8: generate a draft, view and export it, then publish it to the client once', async ({
  page,
}) => {
  await page.goto(`${base}/runs/${COMPLETED}`);
  await expect(page.getByTestId('run-summary')).toBeVisible();
  const generate = page.getByTestId('generate-payroll-report');
  await expect(generate).toBeEnabled();
  await expect(page.locator('#generate-report-note')).toContainText(
    'The client sees nothing until you publish it.',
  );
  await generate.click();
  await expect(page.getByText(/Payroll report generated as a draft \(v\d+\)/)).toBeVisible();

  // Client-side to the Reports tab (the mock keeps the new report in memory).
  await page.getByTestId('open-reports').click();
  const reports = page.getByTestId('tab-reports');
  await expect(reports).toBeVisible();
  const row = reports.getByRole('row').filter({ hasText: 'Generated' }).first();
  await expect(row).toBeVisible();
  await expect(row.getByTestId('report-status')).toHaveText('Draft');
  await expect(row.getByTestId('report-file-name')).toHaveText(
    /^Payroll Report \d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2}( v\d+)?\.pdf$/,
  );
  await expect(row.getByRole('link', { name: /^View Payroll Report/ })).toBeVisible();

  // Export CSV downloads the run's lines and totals.
  const download = page.waitForEvent('download');
  await row.getByTestId('report-export-csv').click();
  expect((await download).suggestedFilename()).toBe('payroll-report.csv');

  // Publish: the dialog says exactly what the client gets.
  await row.getByTestId('report-publish').click();
  const dialog = page.getByTestId('publish-report-dialog');
  await expect(dialog).toContainText('in their client portal, under Documents');
  await expect(dialog).toContainText(
    'One email to their portal login with a secure link to the portal. The email has no amounts, no worker names and no attachment.',
  );
  await page.getByTestId('confirm-publish-report').click();
  await expect(page.getByTestId('report-notice')).toHaveText(
    'Report published. The client was emailed a secure link to their portal.',
  );
  await expect(row.getByTestId('report-status')).toContainText('Published');
  // Once: a published report offers no second publish.
  await expect(row.getByTestId('report-publish')).toHaveCount(0);
  // Reports added before N8 stay drafts with no publish when they have no file.
  await expect(
    reports.getByTestId('report-status').filter({ hasText: 'Draft' }).first(),
  ).toBeVisible();
});
