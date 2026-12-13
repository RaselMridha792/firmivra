// Client Portal Review 3 R14: the calculators use the larger standard deduction when itemized
// deductions are smaller, update as the inputs change, and lead back to the calculators. Mock mode,
// synthetic numbers.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('Quarterly Estimate: a small itemized amount uses the standard deduction, live', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/calculator/quarterly-estimate'));
  await page.getByLabel('Expected 2026 W-2 Wages').fill('60000');
  await page.getByLabel('Itemized Deduction').check();
  await page.getByLabel('Estimated Itemized Deductions').fill('5000');
  const result = page.getByTestId('quarterly-result');
  // No Calculate press: the estimate follows the inputs.
  await expect(result).toContainText('the standard deduction was used', { timeout: 60_000 });
  await page.getByLabel('Estimated Itemized Deductions').fill('20000');
  await expect(result).not.toContainText('the standard deduction was used');

  await page.getByRole('link', { name: 'Back to Calculators' }).click();
  await expect(page).toHaveURL(portal('/lvp/calculator'));
});

// Client Portal Review 3 R14 changed this: the client's Itemized choice is kept and explained,
// never swapped for the standard deduction behind their back.
test('Tax Bracket: a small itemized amount is kept and explained', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/calculator/tax-bracket'));
  await page.getByLabel('Filing Status').selectOption('HEAD_OF_HOUSEHOLD');
  await page.getByLabel('Annual Income').fill('50000');
  await page.getByLabel('Itemized Deduction').check();
  await page
    .getByLabel(/Itemized Deductions/)
    .last()
    .fill('10000');
  await page.getByRole('button', { name: 'Calculate My 2026 Federal Tax' }).click();
  const result = page.getByTestId('tax-bracket-result');
  await expect(result).toContainText('You chose Itemized Deduction', { timeout: 60_000 });
  await expect(result).toContainText('Itemized Deduction — $10,000');
  await expect(result).toContainText('$40,000');
  // After the first result, a change updates it without pressing Calculate again.
  await page.getByLabel('Annual Income').fill('60000');
  await expect(result).toContainText('$50,000');
  await expect(page.getByRole('link', { name: 'Back to Calculators' })).toBeVisible();
});
