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

// Client Portal Review 3 R14: every calculator asks "Will your spouse itemize?" the same way:
// Yes, No or Unsure. Only Yes takes the standard deduction away; Unsure says what it assumed.
for (const [path, resultId, calculate] of [
  ['tax-bracket', 'tax-bracket-result', 'Calculate My 2026 Federal Tax'],
  ['tax-return', 'tax-return-result', 'Get My Tax Estimate'],
  ['quarterly-estimate', 'quarterly-result', null],
] as const) {
  test(`${path}: Married Filing Separately asks Yes, No or Unsure`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(portal(`/lvp/calculator/${path}`));
    await page.getByLabel('Filing Status').selectOption('MARRIED_SEPARATE');
    const question = page.getByRole('group', { name: 'Will your spouse itemize deductions?' });
    await expect(question.getByRole('radio')).toHaveCount(3, { timeout: 60_000 });
    await expect(page.getByLabel('My spouse will itemize deductions')).toHaveCount(0);
    const income = page.getByLabel(/^(Annual Income|W-2 Wages|Expected 2026 W-2 Wages)$/);
    await income.fill('60000');
    if (calculate) await page.getByRole('button', { name: calculate }).click();
    const result = page.getByTestId(resultId);
    await question.getByLabel('Unsure').check();
    await expect(result).toContainText('assumes your spouse does not itemize', {
      timeout: 60_000,
    });
    await expect(result).not.toContainText('standard deduction is $0 for you');
    await question.getByLabel('Yes').check();
    await expect(result).not.toContainText('assumes your spouse does not itemize');
    await question.getByLabel('No').check();
    await expect(result).not.toContainText('assumes your spouse does not itemize');
  });
}

test('Tax Return: the estimate follows each change and is marked out of date when invalid', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/calculator/tax-return'));
  const result = page.getByTestId('tax-return-result');
  await page.getByLabel('W-2 Wages').fill('60000');
  await page.getByRole('button', { name: 'Get My Tax Estimate' }).click();
  await expect(result).toContainText('$60,000', { timeout: 60_000 });
  // No second press: the old result never stays next to new amounts.
  await page.getByLabel('W-2 Wages').fill('80000');
  await expect(result).toContainText('$80,000');
  await expect(result).not.toContainText('$60,000');
  await page.getByLabel('W-2 Wages').fill('abc');
  await expect(page.getByTestId('tax-return-stale')).toBeVisible();
  // No figures next to amounts they no longer match.
  await expect(result).not.toContainText('Total Income');
  await page.getByLabel('W-2 Wages').fill('70000');
  await expect(page.getByTestId('tax-return-stale')).toHaveCount(0);
  await expect(result).toContainText('$70,000');
});
