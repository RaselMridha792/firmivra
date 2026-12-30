import { expect, test } from '@playwright/test';

// Reports Review 3 R-N02 (Reports catalog): Compliance & Deadlines is in Quick Reports and in the
// builder, with its status and effective date. Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

test('Compliance & Deadlines opens from Quick Reports, by effective due date, and a row opens its deadline (R-N02)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(base);
  await page
    .getByTestId('quick-reports')
    .getByRole('link', { name: 'Compliance & Deadlines' })
    .click();
  await expect(page).toHaveURL(/\/reports\/compliance_deadlines/);
  await expect(
    page.getByText(/by the effective due date: the extended date when an extension was filed/),
  ).toBeVisible();
  const table = page.getByTestId('report-table');
  for (const head of ['Status', 'Effective Due Date', 'Days Left'])
    await expect(table.locator('thead')).toContainText(head);
  // Soonest first: what is overdue leads, and nothing completed is among them.
  await expect(table.locator('tbody tr').first()).toContainText('OVERDUE');
  await expect(table.locator('tbody')).not.toContainText('COMPLETED');
  // A list as of today has no range to pick.
  await expect(page.getByRole('button', { name: 'Last 7 Days' })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('compliance.png'), fullPage: true });

  await table.getByTestId('row-link').first().click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}/);
});

test('Deadlines by Status counts every status, and the builder offers the source with its date rule (R-N02)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/deadlines_by_status`);
  const table = page.getByTestId('report-table');
  await expect(table).toContainText('COMPLETED');
  await expect(table).toContainText('OVERDUE');

  await page.goto(`${base}/builder`);
  const step = page.getByTestId('step-1');
  await step.getByLabel('Report Category').selectOption('TAX');
  await step.getByLabel('Data Source').selectOption('compliance_deadlines');
  await page.getByRole('button', { name: 'About Effective Due Date' }).click();
  await expect(page.getByTestId('help-tip')).toContainText(
    'the extended due date when an extension was filed',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('preview-table')).toContainText('Effective Due Date');
  await page.screenshot({ path: test.info().outputPath('builder.png') });
});
