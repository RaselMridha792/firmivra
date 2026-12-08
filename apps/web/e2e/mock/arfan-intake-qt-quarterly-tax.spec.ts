// Intake Forms Review 3, QT rows: Quarterly Tax's four steps carry the review's names, and Step 1
// asks the tax year with the quarters. Mock mode. Synthetic data only.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const origin = `http://portal.localhost:${port}`;

test('Quarterly Tax: the step names and the tax year on Step 1', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/quarterly-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();

  const stepper = page.locator('[aria-label="Intake progress"]');
  await expect(stepper).toBeVisible({ timeout: 60_000 });
  for (const name of [
    'Business Information',
    'Taxes and Income',
    'Business Expenses',
    'Review and Submit',
  ]) {
    await expect(stepper).toContainText(name);
  }
  // Step 1 asks the tax year beside the quarters.
  await expect(page.getByLabel('Tax Year *')).toBeVisible();
  await expect(page.getByText('Which quarter(s) are you filing for?')).toBeVisible();
});
