import { expect, type Page, test } from '@playwright/test';

// Invoices Review 3, what a save must never lose or let through: a scheduled invoice can't be
// edited down to $0.00 (it could never go out); a new invoice waits for the firm's tax rates,
// templates and payment settings, so it is never saved without their defaults; an appointment
// waits for its linked invoice and tax return before it can be booked. Mock mode, as the firm's Owner. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
/** The scheduled invoice, INV-2026-0106. */
const SCHEDULED = '0199b6e1-0000-7000-8000-000000000005';

/** Client 1 of the mock, Jamie Sample, and that client's 2025 Form 1040. */
const JAMIE = '0199b6a1-0000-7000-8000-000000000001';
const JAMIE_RETURN = '0199b6a3-0000-7000-8000-000000000001';
const SHOTS = process.env['INVOICE_SHOTS'];
/** A picture at desktop width and at 390 px, where nothing makes the page scroll sideways. */
async function shoot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-${name}.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-${name}.png`, fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1440, height: 1100 });
}
/** Names the mock calls that fail or are slow from now on ('' for none). */
const failing = (page: Page, calls: string) =>
  page.evaluate((v) => window.sessionStorage.setItem('fv-mock-fail', v), calls);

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

test('an invoice is not saved before the payment settings load, and gets the Default memo', async ({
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
  await failing(page, 'paymentPreferences.get');
  await page.clock.fastForward('06:00');

  await page.getByRole('link', { name: 'Create Invoice' }).first().click();
  await expect(page.getByTestId('page-title')).toHaveText('Create Invoice', { timeout: 60_000 });
  await page.getByLabel('Client *').selectOption({ label: 'Jamie Sample' });
  await expect(page.getByLabel('Notes to Client')).toHaveValue('');
  await page.getByLabel('Description 1 *').fill('Fake review line');
  await page.getByLabel('Rate 1 *').fill('120');
  const problem = page.getByTestId('invoice-defaults-failed');
  await expect(problem).toContainText("Your firm's payment terms couldn't be loaded.");
  const save = page.getByRole('button', { name: 'Save Draft' });
  await expect(save).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Send to Client' })).toBeDisabled();
  await failing(page, '');
  await problem.getByRole('button', { name: 'Try again' }).click();
  await expect(problem).toHaveCount(0);
  await expect(page.getByLabel('Notes to Client')).toHaveValue('Thank you (fake memo).');
  // What was typed is still there.
  await expect(page.getByLabel('Description 1 *')).toHaveValue('Fake review line');
  await save.click();
  await expect(page.getByTestId('page-title')).toHaveText(/^INV-/, { timeout: 60_000 });
  await expect(page.getByTestId('invoice-detail')).toContainText(
    'Notes to Client: Thank you (fake memo).',
  );
});

test('a new invoice waits for the tax rates and templates, and Try again loads them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.addInitScript(() =>
    window.sessionStorage.setItem(
      'fv-mock-fail',
      'paymentPreferences.taxRates,paymentPreferences.templates',
    ),
  );
  await page.goto(app('/invoices/new'));
  const problem = page.getByTestId('invoice-defaults-failed');
  await expect(problem).toContainText(
    "Your firm's tax rates and invoice templates couldn't be loaded.",
    { timeout: 60_000 },
  );
  await expect(page.getByRole('button', { name: 'Save Draft' })).toBeDisabled();
  await shoot(page, 'r16-defaults-failed');
  // Still failing: the message stays. Then they load, and it can be saved.
  await problem.getByRole('button', { name: 'Try again' }).click();
  await expect(problem.getByRole('button', { name: 'Try again' })).toBeEnabled();
  await failing(page, '');
  await problem.getByRole('button', { name: 'Try again' }).click();
  await expect(problem).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save Draft' })).toBeEnabled();
});

test('an appointment waits for its linked tax return', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.addInitScript(() => {
    if (window.sessionStorage.getItem('fv-mock-fail') === null)
      window.sessionStorage.setItem('fv-mock-fail', 'taxReturns.listForClient@slow');
  });
  await page.goto(app(`/calendar/new?clientId=${JAMIE}&taxReturnId=${JAMIE_RETURN}`));
  await expect(page.getByText('Loading the linked tax return…')).toBeVisible({ timeout: 90_000 });
  const book = page.getByRole('button', { name: 'Schedule Appointment' });
  const draft = page.getByRole('button', { name: 'Save as Draft' });
  await expect(book).toBeDisabled();
  await expect(draft).toBeDisabled();
  const link = page.getByLabel('Link to Tax Return');
  await expect(link).toHaveValue(JAMIE_RETURN);
  await expect(book).toBeEnabled();
  await expect(draft).toBeEnabled();

  // When the returns can't be loaded the form says what it would lose, and loads them again.
  await failing(page, 'taxReturns.listForClient');
  await page.reload();
  const lost = page.getByText(/The linked tax return couldn't be loaded/);
  await expect(lost).toBeVisible({ timeout: 90_000 });
  await shoot(page, 'r06-tax-return-failed');
  await failing(page, '');
  await lost.getByRole('button', { name: 'Try again' }).click();
  await expect(link).toHaveValue(JAMIE_RETURN);
  await expect(lost).toHaveCount(0);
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
