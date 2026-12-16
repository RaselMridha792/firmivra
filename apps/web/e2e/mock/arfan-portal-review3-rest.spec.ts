// Client Portal Review 3, the rest of the tab (R15b, R15c, R05, R01, R14, R13, R12, R06, R08, R17):
// the screens as the client sees them in mock mode. Synthetic data only.
import type { PublicPackage } from '@firmivra/types';
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

/** Synthetic LIVE packages for Request a New Service: one priced, one that needs a quote. */
const PACKAGES: PublicPackage[] = [
  {
    id: '7d0c9f8e-1111-4c5a-9d2e-000000000001',
    state: 'LIVE',
    details: {
      name: 'Monthly Bookkeeping',
      shortDescription: 'Reconciled books and a monthly report.',
      category: 'Bookkeeping',
      packagePriceCents: 25_000,
      savingsCents: null,
      included: [{ name: 'Bank reconciliation' }, { name: 'Monthly report' }],
      notIncluded: [{ name: 'Payroll' }],
      bookingTypeId: null,
      addOns: [],
    },
  },
  {
    id: '7d0c9f8e-1111-4c5a-9d2e-000000000002',
    state: 'LIVE',
    details: {
      name: 'Payroll Setup',
      shortDescription: 'Set up payroll for a small team.',
      category: 'Payroll',
      packagePriceCents: null,
      savingsCents: null,
      included: [{ name: 'Payroll setup' }],
      notIncluded: [],
      bookingTypeId: null,
      addOns: [],
    },
  },
];

const noSidewaysScroll = async (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);

test('R15c: the current password comes first; a taken email answers like any other; the change signs out', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/profile'));
  await page.getByRole('button', { name: 'Change Email' }).click({ timeout: 60_000 });
  const dialog = page.getByTestId('email-change-dialog');
  const password = dialog.getByLabel('Current password');
  await expect(password).toHaveAttribute('type', 'password');

  // No password: nothing is sent.
  await dialog.getByLabel('New email address').fill('new-address@example.test');
  await dialog.getByRole('button', { name: 'Send Code' }).click();
  await expect(dialog).toContainText('Enter your current password.');
  // A wrong password is refused.
  await password.fill('Wrong-password-1');
  await dialog.getByRole('button', { name: 'Send Code' }).click();
  // On the password field itself, not as a general error.
  await expect(dialog.getByText('Your current password is not right')).toBeVisible();
  await expect(password).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByRole('alert')).toHaveCount(0);

  // A taken email gets the same answer as any other, and its code never works.
  await password.fill('Fake-current-1');
  await dialog.getByLabel('New email address').fill('taken@example.test');
  await dialog.getByRole('button', { name: 'Send Code' }).click();
  await expect(dialog).toContainText('If that address can be used');
  await expect(dialog).not.toContainText('Another login');
  await dialog.getByLabel('Verification code').fill('000000');
  await dialog.getByRole('button', { name: 'Confirm New Email' }).click();
  await expect(dialog.getByRole('alert')).toContainText('not right or has expired');

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Change Email' }).click();
  await dialog.getByLabel('New email address').fill('new-address@example.test');
  await dialog.getByLabel('Current password').fill('Fake-current-1');
  await dialog.getByRole('button', { name: 'Send Code' }).click();
  await expect(dialog).toContainText('If that address can be used');
  await dialog.getByLabel('Verification code').fill('000000');
  await dialog.getByRole('button', { name: 'Confirm New Email' }).click();
  await expect(dialog.getByRole('status')).toContainText(
    'Your sign-in email is now new-address@example.test',
  );
  await expect(dialog.getByRole('status')).toContainText('signed out on every device');
  await expect(dialog.getByRole('button', { name: 'Sign In Again' })).toBeVisible();
});

test('R15: Login & Security shows where codes go, masked and verified; a new number is not', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(portal('/lvp/profile'));
  const channels = page.getByTestId('security-channels');
  await expect(channels).toContainText('j•••@example.test', { timeout: 60_000 });
  await expect(channels).not.toContainText('jamie.sample');
  await expect(channels.getByRole('listitem').filter({ hasText: 'Email:' })).toContainText(
    'Verified',
  );
  const text = channels.getByRole('listitem').filter({ hasText: 'Text:' });
  await expect(text).toContainText('(•••) •••-0123');
  await expect(text).toContainText('Verified');
  await noSidewaysScroll(page);

  // A new number is saved, and shows as not verified until a text code proves it.
  const phone = page.getByLabel('Phone Number');
  await phone.fill('(770) 555-0188');
  await page.getByRole('button', { name: /Save/ }).first().click();
  await expect(text).toContainText('(•••) •••-0188');
  await expect(text).toContainText('Not verified yet');
});

test('R15b: Cancel My Client Portal Account says what happens and can be kept', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(portal('/lvp/profile'));
  await page
    .getByRole('button', { name: 'Cancel My Client Portal Account' })
    .click({ timeout: 60_000 });
  const dialog = page.getByTestId('cancel-portal-dialog');
  await expect(dialog).toContainText('signed out');
  await expect(dialog).toContainText('records are kept');
  await expect(dialog).toContainText('not cancelled');
  await noSidewaysScroll(page);
  await dialog.getByRole('button', { name: 'Keep My Account' }).click();
  await expect(dialog).toBeHidden();
});

test('R05: every portal page names Firmivra; Business documents filter and show all in place', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/business'));
  await expect(page.getByText('Powered by Firmivra')).toBeVisible({ timeout: 60_000 });
  for (const label of ['Category', 'Service', 'Year', 'Status']) {
    await expect(page.getByLabel(label, { exact: true })).toBeVisible();
  }
  await page.getByLabel('Search documents').fill('no-file-has-this-name');
  await expect(page.getByText('No documents match')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByLabel('Search documents')).toHaveValue('');
});

test('R01: the side menu folds to icons, keeps every name, and stays folded after reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/business'));
  const sidebar = page.getByTestId('portal-sidebar');
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false', { timeout: 60_000 });
  // On Business, Home is the way back but not the current page.
  const menu = page.getByRole('navigation', { name: 'Main' }).first();
  await expect(menu.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current');
  await menu.getByRole('button', { name: 'Collapse menu' }).click();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await expect(menu.getByRole('link', { name: 'My Documents' })).toBeVisible();
  await page.reload();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true', { timeout: 60_000 });
  await menu.getByRole('button', { name: 'Expand menu' }).click();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
});

test('R14: the Bracket Calculator keeps Itemized and explains it and the effective rate', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/calculator/tax-bracket'));
  await page.getByLabel('Itemized Deduction').check({ timeout: 60_000 });
  await page.getByLabel('Estimated Itemized Deductions').fill('1000');
  await page.getByRole('button', { name: /Calculate/ }).click();
  const result = page.getByTestId('tax-bracket-result');
  await expect(result).toContainText('You chose Itemized Deduction');
  await expect(result).toContainText('Itemized Deduction — $1,000');
  await expect(page.getByTestId('effective-rate-note')).toContainText('taxable income');
});

test('R14: Quarterly asks Yes/No/Unsure, never reads a blank prior year as $0, labels installments', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/calculator/quarterly-estimate'));
  await page.getByLabel('Filing Status').selectOption('MARRIED_SEPARATE', { timeout: 60_000 });
  const spouse = page.getByRole('group', { name: 'Will your spouse itemize deductions?' });
  for (const answer of ['Yes', 'No', 'Unsure']) {
    await expect(spouse.getByLabel(answer, { exact: true })).toBeVisible();
  }
  const result = page.getByTestId('quarterly-result');
  // The lead's Dec 13 review: a blank answer is not a quiet No; the estimate says what it assumes.
  await expect(result).toContainText('Answer "Will your spouse itemize deductions?" above');
  await spouse.getByLabel('Unsure', { exact: true }).check();
  await expect(result).not.toContainText('Answer "Will your spouse');
  await expect(result).toContainText('assumes your spouse does not itemize');
  await expect(result).toContainText('each of 4 installments');
  await expect(result).toContainText(/January 15, \d{4}/);

  await page.getByLabel(/prior-year safe harbor/).check();
  await expect(page.getByTestId('quarterly-stale')).toContainText('total tax and AGI');
  await page.getByRole('button', { name: 'Calculate My Estimated Tax Payment' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'A blank is not $0' })).toBeVisible();
  await page.getByLabel(/Total Tax$/).fill('2000');
  await page.getByLabel(/AGI$/).fill('-5000');
  await expect(page.getByTestId('quarterly-stale')).toHaveCount(0);
});

test('R13: Contact Support on Home starts a message naming the page, which the client can edit', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/home'));
  await page.getByTestId('contact-support').click({ timeout: 60_000 });
  const help = page.getByTestId('help-dialog');
  await expect(help).toContainText('Home');
  await help.getByRole('link', { name: 'Send a Message' }).click();
  await expect(page.getByRole('dialog', { name: 'Contact Support' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByLabel('Subject')).toHaveValue('Help with Home');
});

test('R12: Request a New Service stays in the portal, with search, prices, quotes and details', async ({
  page,
}) => {
  // The public package list is served here, as r56-public-packages serves one package.
  await page.route('**/api/v1/portal/lvp/packages', (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(PACKAGES) }),
  );
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(portal('/lvp/services'));
  await page.getByRole('link', { name: 'Request a New Service' }).click({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/lvp\/services\/new$/);
  const catalog = page.getByTestId('catalog');
  await expect(catalog).toContainText('Monthly Bookkeeping', { timeout: 60_000 });
  await expect(catalog).toContainText('$250.00');
  await expect(catalog).toContainText('Quote needed');
  await page.getByLabel('Search services').fill('payroll');
  await expect(catalog).not.toContainText('Monthly Bookkeeping');
  await catalog.getByRole('button', { name: 'View Details' }).click();
  const details = page.getByTestId('package-details');
  await expect(details).toContainText('You are not signed up or charged');
  await expect(page.getByRole('link', { name: 'Go to Website' })).toBeVisible();
  await noSidewaysScroll(page);
});

test('R08: a share link to a file this login cannot see says so plainly', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/documents?source=firm&doc=00000000-0000-4000-8000-000000000000'));
  await expect(page.getByTestId('shared-file-missing')).toBeVisible({ timeout: 60_000 });
});

test('R17: the pending count is the firm invitations waiting for the client', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/appointments'));
  await expect(page.getByTestId('appointment-stat').nth(1)).toContainText(
    'Waiting for Your Confirmation',
    { timeout: 60_000 },
  );
});
