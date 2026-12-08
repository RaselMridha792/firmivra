// Intake Forms Review 3, AT rows: Annual Tax asks the tax year first and says it after, has the
// taxpayer's Employer Name, the two new residency choices, the two dependent questions and the
// documents acknowledgement. Mock mode. Synthetic data only.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const origin = `http://portal.localhost:${port}`;

test('Annual Tax: tax year, employer, residency and dependent questions', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/annual-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();

  const year = page.getByLabel('Tax Year You Are Filing For *');
  await expect(year).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel('Employer Name')).toBeVisible();
  await expect(page.getByLabel('U.S. resident for tax purposes')).toBeVisible();
  await expect(page.getByLabel('Not sure, please review')).toBeVisible();

  // The chosen year is the one the form says from then on.
  await year.fill('2023');
  await expect(page.getByText('types of income you received in 2023')).toBeVisible();

  await page
    .getByRole('group', { name: /Do you have any dependents/ })
    .getByLabel('Yes')
    .check();
  await expect(
    page.getByLabel(/how many months did this dependent live with you/).first(),
  ).toBeVisible();
  await expect(page.getByText('Could anyone else claim this person?').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/at-annual-step1.png', fullPage: true });
});
