import { expect, test } from '@playwright/test';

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
