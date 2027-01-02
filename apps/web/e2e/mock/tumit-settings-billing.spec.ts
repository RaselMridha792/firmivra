import { expect, test } from '@playwright/test';

// Settings > Billing & Subscriptions (/settings/billing), in mock mode (playwright.mock.config.ts),
// signed in as the Owner. Octavia's Billing guide of Oct 18: the firm's plan, usage, billing
// details and invoices, and plan or contact changes as requests to Firmivra. The mock keeps its
// data in the page. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const billing = `http://app.localhost:${port}/settings/billing`;

test('shows the plan, the usage, the billing details and the invoices, and opens one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(billing);
  await expect(page).toHaveTitle('Billing & subscriptions');
  const plan = page.getByTestId('billing-plan');
  await expect(plan).toContainText('Team Pro', { timeout: 60_000 });
  await expect(plan).toContainText('Active');
  await expect(plan).toContainText('Next billing date: Nov 18, 2026');
  const usage = page.getByTestId('billing-usage');
  await expect(usage).toContainText('8 / 10');
  await expect(usage).toContainText('1 / 2');
  await expect(page.getByTestId('billing-details')).toContainText('Sample Billing Contact');
  await expect(page.getByTestId('billing-details')).toContainText('100 Sample Road');
  await expect(page.getByTestId('billing-method')).toContainText('No payment method on file');
  await expect(page.getByTestId('billing-method')).toContainText(
    'Last payment: Credit Card, $99.00 on Oct 18, 2026 (INV-1026)',
  );

  const invoices = page.getByRole('table', { name: 'Subscription invoices' });
  await expect(invoices.getByRole('row')).toHaveCount(4);
  await expect(page.getByRole('link', { name: 'Download INV-1026 as PDF' })).toHaveAttribute(
    'href',
    /\/api\/v1\/business\/billing\/invoices\/.+\/pdf$/,
  );
  await page.getByRole('button', { name: 'View INV-1026' }).click();
  const view = page.getByRole('dialog', { name: 'Invoice INV-1026' });
  await expect(view).toContainText('Team Pro (Monthly)');
  await expect(view).toContainText('Balance due');
  await view.getByRole('button', { name: 'Close', exact: true }).click();

  await plan.getByRole('button', { name: 'View plan details' }).click();
  const details = page.getByRole('dialog', { name: 'Team Pro' });
  await expect(details).toContainText('$99.00/month');
  await expect(details).toContainText('Client portal');
  await details.getByRole('button', { name: 'Close', exact: true }).click();

  await expect(page.getByRole('link', { name: 'Payments & Payouts' })).toHaveAttribute(
    'href',
    '/settings/payments',
  );
});

// G-BIL-8: by status as well as by period; another filter starts at its first page.
test('filters the invoices by status and period, and says when none match', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.goto(billing);
  const card = page.getByTestId('billing-invoices');
  const rows = card.getByRole('table', { name: 'Subscription invoices' }).getByRole('row');
  await expect(rows).toHaveCount(4, { timeout: 60_000 });
  const status = card.getByLabel('Invoice status');
  const period = card.getByLabel('Invoice period');
  await expect(status.getByRole('option')).toHaveText([
    'All statuses',
    'Pending',
    'Partially Paid',
    'Paid',
    'Overdue',
    'Voided',
    'Partially Refunded',
    'Refunded',
  ]);
  await status.selectOption('Partially Refunded');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('INV-1024');

  // Fourteen in all, ten a page: the second page, then another filter shows its first page.
  await status.selectOption('All statuses');
  await period.selectOption('All invoices');
  await expect(rows).toHaveCount(11);
  await card.getByRole('button', { name: /next/i }).click();
  await expect(rows).toHaveCount(5);
  await status.selectOption('Paid');
  await expect(rows).toHaveCount(11);
  await expect(rows.nth(1)).toContainText('INV-1026');

  await status.selectOption('Overdue');
  await expect(card).toContainText('No invoices match the filter');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await card.getByRole('button', { name: 'Show all invoices' }).press('Enter');
  await expect(rows).toHaveCount(11);
  await expect(status).toHaveValue('ALL');
});

// G-BIL-1: a card that did not load says so, with Retry; an empty one never looks like it.
test('cards that did not load say so, and Retry loads them', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('fv-mock-fail-set')) {
      sessionStorage.setItem('fv-mock-fail-set', '1');
      sessionStorage.setItem(
        'fv-mock-fail',
        'firmBilling.overview,firmBilling.invoices,firmBilling.invoice',
      );
    }
  });
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.goto(billing);
  for (const id of ['billing-plan', 'billing-usage', 'billing-method', 'billing-details']) {
    const failed = page.getByTestId(id).getByTestId('not-loaded');
    await expect(failed).toContainText('Could not load this right now.', { timeout: 60_000 });
    await expect(failed.getByRole('button', { name: 'Retry' })).toBeVisible();
  }
  const invoices = page.getByTestId('billing-invoices');
  await expect(invoices.getByTestId('not-loaded')).toContainText('Could not load the invoices');
  await expect(invoices).not.toContainText('No invoices');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

  await page.evaluate(() => sessionStorage.setItem('fv-mock-fail', 'firmBilling.invoice'));
  const retry = page.getByTestId('billing-method').getByRole('button', { name: 'Retry' });
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('billing-method')).toContainText('No payment method on file');
  await expect(page.getByTestId('billing-plan')).toContainText('Team Pro');
  await invoices.getByRole('button', { name: 'Retry' }).click();
  await expect(invoices.getByRole('row')).toHaveCount(4);
  await expect(page.getByTestId('not-loaded')).toHaveCount(0);

  // One invoice's window does the same.
  await page.getByRole('button', { name: 'View INV-1026' }).click();
  const view = page.getByRole('dialog', { name: 'Invoice' });
  await expect(view.getByTestId('not-loaded')).toBeVisible();
  await page.evaluate(() => sessionStorage.removeItem('fv-mock-fail'));
  await view.getByRole('button', { name: 'Retry' }).click();
  await expect(view).toContainText('Team Pro (Monthly)');
});

test('a firm with no invoices reads as empty, not as failed', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('fv-mock-empty', 'firmBilling'));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(billing);
  const invoices = page.getByTestId('billing-invoices');
  await invoices.getByLabel('Invoice period').selectOption('All invoices', { timeout: 60_000 });
  await expect(invoices).toContainText('No invoices yet');
  await expect(page.getByTestId('billing-plan')).toContainText('not connected');
  await expect(page.getByTestId('not-loaded')).toHaveCount(0);
});

test('asks to upgrade: the plan catalog, what blocks a plan, the review, the request status', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(billing);
  const plan = page.getByTestId('billing-plan');
  await plan.getByRole('button', { name: 'Upgrade Plan' }).click({ timeout: 60_000 });
  const change = page.getByRole('dialog', { name: 'Change Your Firmivra Plan' });
  // Solo Core cannot hold today's staff users: it says why and cannot be chosen.
  const solo = change.getByTestId('plan-SOLO_CORE');
  await expect(solo).toContainText('8 active staff users; Solo Core allows 2');
  await expect(solo.getByRole('button', { name: 'Select Solo Core' })).toBeDisabled();
  await expect(change.getByTestId('plan-TEAM_PRO')).toContainText('Current plan');
  await change.getByRole('button', { name: 'Select Practice Plus' }).click();

  const review = page.getByRole('dialog', { name: 'Review Plan Change' });
  await expect(review).toContainText('Team Pro, $99.00/month');
  await expect(review).toContainText('Practice Plus, Monthly');
  await review.getByRole('button', { name: 'Send Request' }).click();
  await expect(review).toBeHidden();
  await expect(page.getByText('Request #1011 sent to Firmivra')).toBeVisible();
  const status = page.getByTestId('billing-request-plan_change');
  await expect(status).toContainText('Submitted');
  await expect(status).toContainText('Plan change: Team Pro to Practice Plus (Monthly)');
  // The plan itself is unchanged until Firmivra applies it.
  await expect(plan).toContainText('Team Pro · $99.00/month');
});

test('asks Firmivra for a new billing contact', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(billing);
  await page
    .getByTestId('billing-details')
    .getByRole('button', { name: 'Edit Billing Details' })
    .click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog', { name: 'Edit Billing Details' });
  await expect(dialog.getByLabel('Billing contact email')).toHaveValue('billing@lvp.test');
  // Nothing changed: the request names nothing new.
  await dialog.getByRole('button', { name: 'Send Request' }).click();
  await expect(dialog).toContainText('Enter a new contact name or email');
  await dialog.getByLabel('Billing contact email').fill('payables@lvp.test');
  await dialog.getByRole('button', { name: 'Send Request' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('billing-request-billing_contact')).toContainText(
    'Billing contact change',
  );
});
