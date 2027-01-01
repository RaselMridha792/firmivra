import { expect, test } from '@playwright/test';

// /welcome and /apply in the Super Admin pages' style. Tumit's tumit-n04 spec covers the flow.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test('the application form uses the Super Admin wording and fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(app('/apply'));
  await expect(page.getByTestId('page-title')).toHaveText('Apply for a Business Account');
  for (const name of [
    'Business Information',
    'Primary Administrator',
    'Account Details',
    'Agreements',
  ]) {
    await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
  }
  await expect(page.getByLabel('Business Type')).toBeVisible();
  await expect(page.getByLabel('Title / Role')).toBeVisible();
  await expect(page.getByLabel('Requested Start Date')).toHaveAccessibleDescription(
    'Leave blank for as soon as possible.',
  );
  await page.getByRole('button', { name: 'Add Credential' }).click();
  await expect(page.getByLabel('Credential', { exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);
  await page.getByRole('link', { name: 'Back to Welcome' }).click();
  await expect(page).toHaveURL(app('/welcome'));
});

test('the application form offers the plans on the pricing page', async ({ page }) => {
  await page.goto(app('/apply'));
  const plan = page.getByLabel('Requested Plan');
  await expect(plan.locator('option')).toHaveText([
    'SoloFirm',
    'SoloFirm Pro',
    'DuoFirm',
    'TeamFirm',
    'GrowFirm',
    'ScaleFirm',
  ]);
  await expect(plan).toHaveValue('SOLOFIRM');
});

test('the review step names the plan as the form offered it', async ({ page }) => {
  await page.addInitScript(() =>
    window.sessionStorage.setItem('firmivra-mock:team-plan-name', 'Sample Team Plan'),
  );
  await page.goto(app('/apply'));
  await page.getByTestId('business-name').fill('Sample Northstar Tax LLC');
  await page.getByTestId('business-ein').fill('12-3456789');
  await page.getByLabel('Street Address').fill('1 Example Way');
  await page.getByLabel('City').fill('Atlanta');
  await page.getByLabel('State (2-letter code)').fill('GA');
  await page.getByLabel('ZIP Code').fill('30301');
  await page.getByLabel('Tax Preparation').check();
  await page.getByLabel('Full Name').fill('Jordan Sample');
  await page.getByLabel('Email', { exact: true }).fill('jordan@example.test');
  await page.getByLabel('Phone', { exact: true }).fill('+14045550100');
  await page.getByLabel('Requested Plan').selectOption({ label: 'Sample Team Plan' });
  await page.getByLabel('I accept Firmivra’s terms and privacy notice.').check();
  await page.getByLabel('I certify that the information above is accurate.').check();
  await page.getByRole('button', { name: 'Review application' }).click();
  await expect(page.getByRole('heading', { name: 'Review your application' })).toBeVisible();
  await expect(page.getByTestId('application-form')).toContainText('Sample Team Plan');
});

test('welcome offers sign in, apply and activate', async ({ page }) => {
  await page.goto(app('/welcome'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    "Your firm, ready for what's next",
  );
  await expect(page.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/sign-in');
  await expect(page.getByRole('link', { name: 'Start an application' })).toHaveAttribute(
    'href',
    '/apply',
  );
  await expect(page.getByRole('link', { name: 'Activate account' })).toHaveAttribute(
    'href',
    '/activate',
  );
});

test('the firm sign-in page links to the application (Oct 31 test blocker)', async ({ page }) => {
  await page.goto(app('/sign-in'));
  await expect(page.getByTestId('apply-link')).toHaveText(
    'New to Firmivra? Apply for a business account',
  );
  await page.getByRole('link', { name: 'Apply for a business account' }).click();
  await expect(page).toHaveURL(app('/apply'));
  await expect(page.getByTestId('page-title')).toHaveText('Apply for a Business Account');
});
