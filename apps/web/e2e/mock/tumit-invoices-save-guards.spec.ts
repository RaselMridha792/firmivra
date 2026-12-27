import { expect, test } from '@playwright/test';

// Invoices Review 3, what a save must never lose or let through: a scheduled invoice can't be
// edited down to $0.00 (it could never go out); an invoice saved before the payment settings
// loaded still gets the firm's Default memo; an appointment opened from an invoice waits for that
// invoice before it can be booked. Mock mode, as the firm's Owner. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
/** The scheduled invoice, INV-2026-0106. */
const SCHEDULED = '0199b6e1-0000-7000-8000-000000000005';

test.describe.configure({ timeout: 240_000 });

test('a scheduled invoice can’t be edited down to $0.00', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app(`/invoices/${SCHEDULED}/edit`));
  await expect(page.getByTestId('invoice-correction')).toBeVisible({ timeout: 60_000 });
  await page.getByLabel('Rate 1 *').fill('0');
  await expect(page.getByTestId('invoice-total')).toHaveText('$0.00');
  await page.getByLabel('Reason for the change *').fill('Waived (fake)');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByTestId('invoice-save-failure')).toHaveText(
    'A scheduled invoice must leave something to pay. Add an amount, or cancel the invoice instead. Nothing was changed on the invoice.',
  );
  await expect(page).toHaveURL(/\/edit$/);
  // With an amount again it saves, and stays scheduled.
  await page.getByLabel('Rate 1 *').fill('310');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByTestId('page-title')).toHaveText('INV-2026-0106', { timeout: 60_000 });
  await expect(page.getByTestId('invoice-detail-status')).toContainText('Scheduled');
});

test('an invoice saved before the payment settings loaded still gets the Default memo', async ({
  page,
}) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/settings/payments'));
  await page.getByLabel('Default memo').fill('Thank you (fake memo).', { timeout: 60_000 });
  const actions = page.getByTestId('billing-actions');
  await actions.getByRole('button', { name: 'Save Changes' }).click();
  await expect(actions.getByRole('status')).toHaveText('Changes saved.');
  await page.getByRole('link', { name: 'Invoices & Payments' }).first().click();
  await expect(page.getByTestId('page-title')).toHaveText('Invoices & Payments', {
    timeout: 60_000,
  });
  // The settings read here is forgotten after five minutes, and the next read fails.
  await page.evaluate(() =>
    window.sessionStorage.setItem('fv-mock-fail', 'paymentPreferences.get'),
  );
  await page.clock.fastForward('06:00');

  await page.getByRole('link', { name: 'Create Invoice' }).first().click();
  await expect(page.getByTestId('page-title')).toHaveText('Create Invoice', { timeout: 60_000 });
  await page.getByLabel('Client *').selectOption({ label: 'Jamie Sample' });
  await expect(page.getByLabel('Notes to Client')).toHaveValue('');
  await page.getByLabel('Description 1 *').fill('Fake review line');
  await page.getByLabel('Rate 1 *').fill('120');
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(page.getByTestId('page-title')).toHaveText(/^INV-/, { timeout: 60_000 });
  await expect(page.getByTestId('invoice-detail')).toContainText(
    'Notes to Client: Thank you (fake memo).',
  );
});

test('an appointment opened from an invoice can’t be booked before the invoice is looked up', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-10-14T12:00:00-04:00'));
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/invoices'));
  await page.getByRole('button', { name: 'Actions for INV-2026-0106' }).click({ timeout: 60_000 });
  await page.evaluate(() => window.sessionStorage.setItem('fv-mock-fail', 'invoices.get@slow'));
  await page.getByRole('menuitem', { name: 'Schedule Follow-Up' }).click();
  await expect(page.getByText('Loading the linked invoice…')).toBeVisible({ timeout: 60_000 });
  const book = page.getByRole('button', { name: 'Schedule Appointment' });
  await expect(book).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save as Draft' })).toBeDisabled();
  await expect(page.getByTestId('linked-invoice')).toContainText('INV-2026-0106');
  await expect(book).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Save as Draft' })).toBeEnabled();
});
