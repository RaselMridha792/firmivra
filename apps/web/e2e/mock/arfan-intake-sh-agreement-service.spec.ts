import { expect, test } from '@playwright/test';

// Intake guide A SH-02.2: each agreement stays with the service it was written for, and a form
// stays with its service, so its clients never sign another service's agreement. Mock mode,
// synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 180_000 });

test('an agreement pasted for one service is listed under that service only', async ({ page }) => {
  await page.goto(app('/settings/legal?tab=agreements'));
  const agreements = page.getByTestId('agreement');
  await expect(agreements).toHaveCount(2);

  await page.getByRole('combobox', { name: 'Service' }).selectOption({ label: 'Payroll' });
  await page.getByRole('button', { name: 'Add agreement' }).click();
  await expect(page.getByText('Service: Payroll')).toBeVisible();
  await page.getByLabel('Title', { exact: true }).fill('Payroll Terms (sample)');
  await page.getByLabel('Agreement text').fill('Synthetic text: hours are due every Tuesday.');
  await page.getByRole('button', { name: 'Publish version 1' }).click();
  await expect(page.getByRole('button', { name: 'Publish version 2' })).toBeVisible();
  await expect(page.getByText('Service: Payroll')).toBeVisible();

  await page.getByRole('button', { name: '← All agreements' }).click();
  await expect(agreements).toHaveCount(3);
  const payroll = agreements.filter({ hasText: 'Payroll Terms (sample)' });
  await expect(payroll).toContainText('Service: Payroll');
  const bookkeeping = agreements.filter({ hasText: 'Bookkeeping Terms (sample)' });
  await expect(bookkeeping).toContainText('Service: Bookkeeping');
  await expect(bookkeeping).toContainText('Version 1');
});

test('a form keeps its service in the builder, and saving keeps it too', async ({ page }) => {
  await page.goto(app('/intake-forms/builder/0199c0d0-0f00-7000-8000-000000000001'));
  const details = page.getByTestId('form-details');
  const service = details.getByRole('combobox', { name: /Service \/ Category/ });
  await expect(service).toBeDisabled();
  await expect(service).toHaveValue('PERSONAL_TAX');
  await expect(details).toContainText("Clients sign that service's agreement.");

  await page.getByLabel('Form Name').fill('Personal Tax Intake Form 2');
  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(page.getByText('The published form is unchanged.')).toBeVisible();
  await expect(service).toHaveValue('PERSONAL_TAX');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
});
