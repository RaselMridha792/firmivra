import { expect, type Page, test } from '@playwright/test';

// Client Portal Review 3 R04. The sign-up form asks a Business for its name and address and
// whether it has an EIN (never the number), and lets a person say they aren't sure of the account
// type. The firm sees the business, overrides a possible match with a reason and evidence, and
// confirms an unsure account type when approving. Mock mode (playwright.mock.config.ts), as a
// visitor and as the Owner: Lee Roe matches CL-10005 by phone and wasn't sure of the type, Jane
// Roe is a Business. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const app = (path: string) => `http://app.localhost:${port}${path}`;
const panel = (page: Page) => page.getByTestId('sign-up-panel');
const noSidewaysScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);

test.describe.configure({ timeout: 180_000 });

async function openForm(page: Page) {
  await page.goto(portal('/lvp/sign-up'));
  const form = page.getByTestId('sign-up-form');
  await expect(form.getByRole('button', { name: 'Create Account' })).toBeEnabled({
    timeout: 60_000,
  });
  return form;
}

async function review(page: Page, name: string, width = 1440) {
  await page.setViewportSize({ width, height: 1000 });
  await page.goto(app('/sign-ups'));
  await page.getByRole('button', { name: `Review ${name}'s request` }).click({ timeout: 60_000 });
  await expect(panel(page)).toContainText(name);
}

test('a Business sign-up needs the business name, address and EIN answer; an Individual does not', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const form = await openForm(page);
  await expect(form.getByTestId('sign-up-business')).toHaveCount(0);
  await form.getByRole('radio', { name: /^Business/ }).check();
  const business = form.getByTestId('sign-up-business');
  await expect(business).toBeVisible();

  await form.getByRole('button', { name: 'Create Account' }).click();
  for (const message of [
    'Enter the business name',
    'Enter the street address',
    'Enter the city',
    'Choose the state',
    'Enter a ZIP code, such as 30044',
    'Choose an answer',
  ]) {
    await expect(business.locator('p', { hasText: message })).toBeVisible();
  }

  // The number is never asked for here; a business with an EIN is told so.
  const ein = business.getByLabel('Does the business have an EIN? *');
  const later = business.getByText("Don't enter the number here.");
  await ein.selectOption({ label: "No, it doesn't need one" });
  await expect(later).toHaveCount(0);
  await ein.selectOption({ label: 'Yes' });
  await expect(later).toBeVisible();

  await form.getByRole('radio', { name: /^Individual/ }).check();
  await expect(form.getByTestId('sign-up-business')).toHaveCount(0);
});

test('a complete Business sign-up, unsure of its type, goes on to Verify Email', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const form = await openForm(page);
  await form.getByLabel('Full Name *').fill('Riley Example');
  await form.getByLabel('Email Address *').fill('riley@example.test');
  await form.getByLabel('Phone Number *').fill('(404) 555-0123');
  await form.getByLabel('Create a Password *').fill('Sample-pass-2026');
  await form.getByLabel('Confirm Password *').fill('Sample-pass-2026');
  await form.getByRole('radio', { name: /^Business/ }).check();
  await form.getByRole('checkbox', { name: /I'm not sure which type fits/ }).check();
  await form.getByLabel('Business Name *').fill('Example Bakery LLC');
  await form.getByLabel('Business Street Address *').fill('100 Example Street');
  await form.getByLabel('City *').fill('Lawrenceville');
  await form.getByLabel('State *').selectOption('GA');
  await form.getByLabel('ZIP Code *').fill('30046');
  await form.getByLabel('Does the business have an EIN? *').selectOption('TO_BE_APPLIED_FOR');
  await noSidewaysScroll(page);
  await form.getByRole('radio', { name: /Lawrenceville Office/ }).check();
  await form.getByRole('checkbox', { name: 'I agree to the' }).check();
  await form.getByRole('button', { name: 'Create Account' }).click();
  await expect(page).toHaveURL(portal('/lvp/sign-up/verify-email'), { timeout: 60_000 });
});

test('the firm sees what a Business sign-up says about the business', async ({ page }) => {
  await review(page, 'Jane Roe');
  await expect(panel(page)).toContainText('Roe Garden Supply LLC');
  await expect(panel(page)).toContainText('456 Sample Rd, Suite 2, Lawrenceville, GA 30046');
  await expect(panel(page)).toContainText('Still to apply for one');
  // An email match is never overridden: one email, one client.
  await expect(panel(page).getByRole('button', { name: 'Override Match' })).toHaveCount(0);
});

test('an override needs a reason and evidence; approving then asks for the account type', async ({
  page,
}) => {
  await review(page, 'Lee Roe');
  const p = panel(page);
  await expect(p.getByTestId('classification-review')).toContainText('Account type to confirm');
  await expect(p.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();

  await p.getByRole('button', { name: 'Override Match' }).click();
  const dialog = page.getByRole('dialog');
  const override = dialog.getByRole('button', { name: 'Override Match' });
  await dialog.getByLabel('Reason for the override').fill('Two people share this phone');
  await expect(override).toBeDisabled();
  await dialog.getByLabel('What you checked').fill('Called the number on the record');
  await override.click();
  await expect(page.getByTestId('sign-ups-feedback')).toContainText(
    'The possible match for Lee Roe is overridden. You can now approve the request.',
  );
  const activity = page.getByTestId('sign-up-activity');
  await expect(activity).toContainText('Possible match overridden by Fake Owner');
  await expect(activity).toContainText('Two people share this phone');
  await expect(activity).toContainText('Called the number on the record');
  await expect(p).toContainText('Your firm reviewed the possible matches.');

  await p.getByRole('button', { name: 'Approve', exact: true }).click();
  const approve = dialog.getByRole('button', { name: 'Approve' });
  await expect(approve).toBeDisabled();
  await dialog.getByLabel('Account type for the client record').selectOption('BUSINESS');
  await approve.click();
  await expect(page.getByTestId('sign-ups-feedback')).toContainText('Lee Roe is approved');
});

test('the list marks an unsure account type, and the panel fits a phone', async ({ page }) => {
  await review(page, 'Lee Roe', 390);
  await expect(page.getByText('Confirm account type').first()).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Override Match' })).toBeVisible();
  await noSidewaysScroll(page);
});
