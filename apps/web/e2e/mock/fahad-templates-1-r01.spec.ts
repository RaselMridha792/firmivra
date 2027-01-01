import { expect, test, type Page } from '@playwright/test';

// R3-R01: "Use a Template" in context. Appointments and Invoices offer the firm's active templates
// of their own kind; choosing one fills the message box with its words (still editable), the
// template itself is not changed, and the picker links to where templates are set up.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
test.use({ viewport: { width: 1440, height: 1000 } });

/**
 * Picks a template and uses `words`. Nobody is chosen in these forms, so the client's fields are
 * never filled with made-up values: the words cannot be used while a [Field] is left in them.
 */
async function pick(page: Page, target: string, template: string, words: string) {
  await page.locator(`[data-testid="use-template"][data-target="${target}"]`).click();
  const picker = page.getByTestId('template-picker');
  await expect(picker.getByTestId('template-list')).toBeVisible();
  await expect(picker.getByRole('link', { name: /Manage .* templates/ })).toBeVisible();
  await picker.getByRole('button', { name: `Use ${template}` }).click();
  await expect(picker).toBeHidden();
  // R3-R03: the filled words are reviewed before they are used.
  const review = page.getByTestId('template-review');
  const box = review.getByLabel('Words to use');
  await expect(box).toHaveValue(/\[Client First Name\]/);
  await expect(box).not.toHaveValue(/Jamie/);
  const use = page.getByRole('button', { name: 'Use these words' });
  await expect(use).toBeDisabled();
  await box.fill(words);
  await use.click();
  await expect(review).toBeHidden();
}

test('R3-R01: an appointment confirmation message comes from an Appointment template', async ({
  page,
}) => {
  await page.goto(app('/calendar/new'));
  const box = page.getByLabel('Confirmation message (optional)', { exact: true });
  await expect(box).toHaveValue('');
  await pick(page, 'Confirmation message', 'Appointment Confirmation', 'You are confirmed.');
  await expect(box).toHaveValue('You are confirmed.');
  await expect(page.getByTestId('confirmation-template-note')).toContainText(
    'From “Appointment Confirmation”',
  );
  // Still the firm's own words to edit: typing keeps the change and drops the "From" note.
  await box.fill('Please bring last year’s return.');
  await expect(box).toHaveValue('Please bring last year’s return.');
  await expect(page.getByTestId('confirmation-template-note')).toBeHidden();
});

test('R3-R01: an invoice note comes from an Invoice & Payment template, only that kind listed', async ({
  page,
}) => {
  await page.goto(app('/invoices/new'));
  await page.locator('[data-testid="use-template"][data-target="Notes to Client"]').click();
  const list = page.getByTestId('template-picker').getByTestId('template-list');
  await expect(list).toContainText('Invoice Issued');
  await expect(list).not.toContainText('Appointment Confirmation');
  await page.getByRole('button', { name: 'Cancel' }).click();

  await pick(page, 'Notes to Client', 'Invoice Issued', 'Thank you for your business.');
  await expect(page.getByLabel('Notes to Client', { exact: true })).toHaveValue(
    'Thank you for your business.',
  );
  await expect(page.getByTestId('notes-template-note')).toContainText('From “Invoice Issued”');
});

test('R3-R01: the template itself is not changed by using it', async ({ page }) => {
  await page.goto(app('/invoices/new'));
  await pick(page, 'Notes to Client', 'Invoice Issued', 'Thank you for your business.');
  await page.getByLabel('Notes to Client', { exact: true }).fill('Edited for this invoice only.');
  await page.goto(app('/templates/library/invoice-payment'));
  await page.getByRole('link', { name: 'Invoice Issued' }).first().click();
  await expect(page.getByText('Edited for this invoice only.')).toHaveCount(0);
});

test('R3-R01: the appointment’s date and time come from the form, not from samples', async ({
  page,
}) => {
  await page.goto(app('/calendar/new?date=2027-03-11&time=14:00'));
  await page.locator('[data-testid="use-template"][data-target="Confirmation message"]').click();
  await page
    .getByTestId('template-picker')
    .getByRole('button', { name: 'Use Appointment Confirmation' })
    .click();
  await expect(page.getByTestId('template-review').getByLabel('Words to use')).toHaveValue(
    /Thursday, March 11, 2027 at 2:00 PM/,
  );
});
