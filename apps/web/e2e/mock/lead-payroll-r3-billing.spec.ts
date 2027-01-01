import { expect, test } from '@playwright/test';

// Payroll Review 3 F13 (Dec 13): Service & Billing names the recurring invoice that bills the
// service, and pausing that service's billing shows on the recurring invoice's own page, with no
// send day from the stop day on. Mock mode, as an Owner (the API's part is in
// apps/api/test/e2e/payroll-billing.e2e.test.ts).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;

test('F13: the billing pause of a Payroll service shows on its recurring invoice', async ({
  page,
}) => {
  await page.goto(`${app}/payroll`);
  await page.getByRole('button', { name: /^Actions for Green Leaf/ }).click();
  await page.getByRole('menuitem', { name: 'Pause or Resume Billing' }).click();
  const dialog = page.getByRole('dialog', { name: 'Service & Billing' });
  const schedule = dialog.getByTestId('service-billing-schedule');
  await expect(schedule.getByRole('link')).toHaveText(/^Recurring invoice · next /);
  await expect(dialog.getByLabel('Billing only')).toBeChecked();
  await dialog.getByLabel('I confirm these changes.').check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(
    page.getByText(/^Payroll for Green Leaf Café LLC: Billing pauses from /),
  ).toBeVisible();

  await page.getByRole('button', { name: /^Actions for Green Leaf/ }).click();
  await page.getByRole('menuitem', { name: 'Pause or Resume Billing' }).click();
  await expect(dialog.getByTestId('service-billing-state')).toContainText('Paused from');
  await page.evaluate(() =>
    window.sessionStorage.setItem('firmivra-mock:recurring-stop-passed', 'on'),
  );
  await dialog.getByTestId('service-billing-schedule').getByRole('link').click();
  await page.waitForURL(/\/invoices\/recurring\/[0-9a-f-]{36}$/);
  const note = page.getByTestId('recurring-billing-stop');
  await expect(note).toContainText(/^Billing for .+ is paused from /);
  await expect(note).toContainText('Invoices already made are not changed.');
  // A period passed by since says why in the history.
  await expect(page.getByTestId('recurring-history')).toContainText(
    'Skipped: billing for the service is stopped',
  );
  await page.screenshot({ path: test.info().outputPath('recurring-billing-stop.png') });
});
