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

// Intake guide A QT-01.2 and QT-02.1: the service and the tax agencies are asked on Step 1, and
// the state and local questions open only for the agencies chosen.
test('Quarterly Tax: the service and the agencies on Step 1', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/quarterly-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();
  await expect(page.locator('[aria-label="Intake progress"]')).toBeVisible({ timeout: 60_000 });

  await expect(page.getByText('What do you need for these quarter(s)?')).toBeVisible();
  await expect(page.getByLabel('Make or schedule an estimated tax payment')).toBeVisible();
  await expect(page.getByText('Which tax agencies is this for?')).toBeVisible();
  await expect(page.getByText(/Have you already paid estimated taxes/)).toBeVisible();
  await expect(page.getByText('Which city or county tax agency?')).toHaveCount(0);
  await expect(page.getByText('Which state(s)?')).toHaveCount(0);

  await page.getByLabel('Local (city or county)').check();
  await expect(page.getByLabel('Which city or county tax agency? *')).toBeVisible();
  await page.getByLabel('State', { exact: true }).check();
  await expect(page.getByText('Which state(s)?')).toBeVisible();
  await page.getByLabel('Something else').check();
  await expect(page.getByLabel('Please describe what you need *')).toBeVisible();
  // The old "Have you paid estimated taxes" yes/no and its free-text details are gone.
  await expect(page.getByText('Please list the estimated payments')).toHaveCount(0);

  // 390 px: no sideways scroll.
  await page.setViewportSize({ width: 390, height: 900 });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});
