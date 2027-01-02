import { expect, type Page, test } from '@playwright/test';

// Templates M07, in mock mode: an invoice's page offers Message Client. The messages that fit the
// invoice's state are offered (an overdue one: issued or overdue notice), the matching Invoice &
// Payment templates are listed first and marked Suggested, the chosen one fills the subject and
// the message (still editable), and it goes out from the invoice. A draft has no such action.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const invoice = (n: number) =>
  app(`/invoices/0199b6e1-0000-7000-8000-${String(n).padStart(12, '0')}`);
test.use({ viewport: { width: 1440, height: 1000 } });

test('M07: an overdue invoice is messaged from a suggested Invoice & Payment template', async ({
  page,
}) => {
  // INV-2026-0098 (mock row 3): sent, overdue, nothing paid.
  await page.goto(invoice(3));
  await expect(page.getByTestId('page-title')).toHaveText('INV-2026-0098', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Message Client' }).click();
  const dialog = page.getByRole('dialog');
  const about = dialog.getByLabel('About');
  await expect(about).toHaveValue('OVERDUE');
  await expect(about.locator('option')).toHaveText(['Invoice issued', 'Overdue notice']);

  await dialog.locator('[data-testid="use-template"][data-target="invoice-message"]').click();
  const picker = page.getByTestId('template-picker');
  const rows = picker.getByTestId('template-list').locator('li');
  // The overdue notices come first, marked Suggested; the others follow, unmarked.
  await expect(rows.first()).toContainText('Payment Overdue');
  await expect(rows.first()).toContainText('Suggested');
  await expect(rows.filter({ hasText: 'Invoice Issued' })).not.toContainText('Suggested');
  await picker.getByRole('button', { name: 'Use Payment Overdue — First Notice' }).click();
  // R3-R12: it goes by email, so the review shows the firm's footer the client gets under it.
  await expect(page.getByTestId('review-footer')).toContainText(
    'footer is added under these words',
  );
  await page.getByRole('button', { name: 'Use these words' }).click();
  await expect(page.getByTestId('template-review')).toBeHidden();

  const form = page.getByTestId('invoice-message');
  await expect(form.getByTestId('invoice-message-template')).toContainText(
    'Payment Overdue — First Notice',
  );
  // The Invoice & Payment starters have no subject of their own: the invoice's number stays.
  await expect(form.getByLabel('Subject')).toHaveValue('Invoice INV-2026-0098');
  const message = form.getByLabel('Message');
  await expect(message).not.toHaveValue('');
  // Still the firm's own words to edit.
  await message.fill('Your invoice is past due. Please pay it this week (fake).');
  await page.getByRole('dialog').getByRole('button', { name: 'Send Message' }).click();
  await expect(page.getByTestId('invoice-notice')).toHaveText(/^Message sent to .+\.$/);
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('M07: a reminder before the due date; a draft has nothing to message about', async ({
  page,
}) => {
  // INV-2026-0101 (mock row 1): sent, due in the future.
  await page.goto(invoice(1));
  await expect(page.getByTestId('page-title')).toHaveText('INV-2026-0101', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Message Client' }).click();
  const about = page.getByRole('dialog').getByLabel('About');
  await expect(about.locator('option')).toHaveText(['Invoice issued', 'Payment reminder']);
  // A message needs words.
  await expect(page.getByRole('dialog').getByLabel('Subject')).toHaveValue('Invoice INV-2026-0101');
  await page.getByRole('dialog').getByRole('button', { name: 'Send Message' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
    'Enter a message, or use a template.',
  );
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  // INV-2026-0107 (mock row 10): a draft.
  await page.goto(invoice(10));
  await expect(page.getByTestId('page-title')).toHaveText('INV-2026-0107', { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Send to Client' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Message Client' })).toHaveCount(0);
});

const send = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Send Message' });
async function openMessage(page: Page, n: number) {
  await page.goto(invoice(n));
  await page.getByRole('button', { name: 'Message Client' }).click({ timeout: 60_000 });
  return page.getByTestId('invoice-message');
}

test('M07: a client without a portal login: it says why, and nothing can be sent or saved', async ({
  page,
}) => {
  // INV-2026-0104 (mock row 12): a client with no active portal login.
  const form = await openMessage(page, 12);
  const why = form.getByTestId('invoice-message-blocked');
  await expect(why).toHaveText('This client has no portal login yet. Invite them first.');
  await form.getByLabel('Message').fill('Your invoice is ready (fake).');
  await expect(send(page)).toBeDisabled();
  await form.getByLabel('Send by').selectOption('PORTAL');
  await expect(why).toHaveText('This client has no portal login yet. Invite them first.');
  await expect(send(page)).toBeDisabled();
});

test('M07: a refused send says what to fix, and trying again sends the same draft', async ({
  page,
}) => {
  const form = await openMessage(page, 1);
  await form.getByLabel('Message').fill('Your invoice for [Unknown Thing] is ready (fake).');
  await send(page).click();
  await expect(form.getByRole('alert')).toHaveText(
    'A [Field] in the message has no value. Replace it, then send.',
  );
  await form.getByLabel('Message').fill('Your invoice is ready (fake).');
  await send(page).click();
  await expect(page.getByTestId('invoice-notice')).toHaveText(/^Message sent to .+\.$/);
  // No draft is left behind in Messages.
  await page
    .getByRole('link', { name: /^Messages/ })
    .first()
    .click();
  await page.getByRole('link', { name: 'New Message' }).first().click();
  await expect(page.getByTestId('compose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('compose')).not.toContainText('Invoice INV-2026-0101');
});

test('M07: a message that was not delivered is never called sent, nor sent twice', async ({
  page,
}) => {
  const form = await openMessage(page, 1);
  await form.getByLabel('Message').fill('Your invoice is ready (fake).');
  await page.evaluate(() =>
    window.sessionStorage.setItem('fv-mock-fail', 'messages.outbound.deliver'),
  );
  await send(page).click();
  await expect(form.getByRole('alert')).toContainText('The email was not delivered');
  await expect(send(page)).toBeDisabled();
  await expect(page.getByTestId('invoice-notice')).toHaveCount(0);
  await form.getByRole('link', { name: 'Open it in Messages' }).click();
  await expect(page.getByTestId('compose-outcome')).toContainText('Not sent', { timeout: 60_000 });
});

test('M07: a paid invoice offers its receipt, also when paid by check or after a declined card', async ({
  page,
}) => {
  // INV-2025-0072 (mock row 8): a declined payment, then paid. INV-2026-0095 (row 15): by check.
  for (const n of [8, 15]) {
    const form = await openMessage(page, n);
    await expect(form.getByLabel('About').locator('option')).toHaveText(['Receipt']);
  }
});

test('M07: a member who may only view messages is not offered one', async ({ page }) => {
  await page.addInitScript(() =>
    window.sessionStorage.setItem(
      'fv-mock-grants',
      JSON.stringify({ MESSAGES: ['VIEW'], COMMUNICATIONS: [] }),
    ),
  );
  await page.goto(invoice(1));
  await expect(page.getByRole('button', { name: 'Preview' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('link', { name: /^Messages/ }).first()).toBeVisible();
  // The menu hides Communications once the grants have loaded.
  await expect(page.getByRole('link', { name: 'Communications', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Message Client' })).toHaveCount(0);
});

/** Opens a template on Notes to Client and gives its review. */
async function reviewNote(page: Page, template: string) {
  await page.locator('[data-testid="use-template"][data-target="Notes to Client"]').click();
  await page.getByRole('button', { name: `Use ${template}`, exact: true }).click();
  return page.getByTestId('template-review');
}

test('a sent invoice being corrected: the note’s balance is the amount on the form', async ({
  page,
}) => {
  await page.goto(app('/invoices/0199b6e1-0000-7000-8000-000000000001/edit'));
  await page.getByLabel('Rate 1 *').fill('600', { timeout: 60_000 });
  // 600 less the invoice's own 25 discount.
  await expect(page.getByTestId('invoice-correction')).toBeVisible();
  const review = await reviewNote(page, 'Invoice Issued');
  await expect(review.getByLabel('Words to use')).toHaveValue(/for \$575\.00 is ready/);
});

test('a repeating invoice: its note never carries the first invoice’s due date', async ({
  page,
}) => {
  await page.goto(app('/invoices/new'));
  await page.getByLabel('Client *').selectOption({ label: 'Jamie Sample' }, { timeout: 60_000 });
  await page.getByLabel('Payment Terms').selectOption('net_30');
  await page.getByLabel('Description 1 *').fill('Monthly close (fake)');
  await page.getByLabel('Rate 1 *').fill('120');
  const repeat = page
    .getByTestId('invoice-recurring')
    .getByRole('switch', { name: 'Repeat this invoice' });
  await repeat.click();
  // While it repeats, the due date is not filled.
  let review = await reviewNote(page, 'Invoice Issued');
  await expect(review.getByRole('alert')).toContainText('[Due Date]');
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Cancel' }).last().click();
  // Filled while it was one-time, then set to repeat: nothing is saved until the date is out.
  await repeat.click();
  review = await reviewNote(page, 'Invoice Issued');
  const words = review.getByLabel('Words to use');
  await expect(words).toHaveValue(/due on [A-Z][a-z]+ \d+, \d{4}/);
  await words.fill((await words.inputValue()).replace(/\[[^\]]+\]/g, 'Fake value'));
  await page.getByRole('button', { name: 'Use these words' }).click();
  await repeat.click();
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(page.getByText('It goes on every invoice')).toBeVisible();
  await expect(page).toHaveURL(/\/invoices\/new/);
  await page.getByLabel('Notes to Client', { exact: true }).fill('Thank you (fake).');
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]+$/);
});
