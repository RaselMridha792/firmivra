import { expect, test } from '@playwright/test';

// Templates M08, in mock mode: New Message (here from an invoice's Send Reminder) offers the
// firm's shared Portal Message templates, filled for the client and reviewed first, still
// editable. Communications lists the same library's Campaign templates: no copies of its own.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
test.use({ viewport: { width: 1440, height: 1000 } });

test('M08: New Message takes its words from a shared Portal Message template', async ({ page }) => {
  // INV-2026-0098 (mock row 3): sent, overdue, nothing paid.
  await page.goto(app('/invoices/0199b6e1-0000-7000-8000-000000000003'));
  await expect(page.getByTestId('page-title')).toHaveText('INV-2026-0098', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Send Reminder' }).click();
  const dialog = page.getByTestId('new-message');
  // The reminder's own subject stays until a template with a subject of its own replaces it.
  const subject = dialog.getByLabel('Subject');
  const before = await subject.inputValue();
  expect(before).toContain('INV-2026-0098');

  await dialog.locator('[data-testid="use-template"][data-target="new-message"]').click();
  const picker = page.getByTestId('template-picker');
  await expect(picker.getByRole('link', { name: 'Manage Portal Message templates' })).toBeVisible();
  await picker.getByRole('button', { name: 'Use New Portal Message Notification' }).click();
  await page.getByRole('button', { name: 'Use these words' }).click();
  await expect(page.getByTestId('template-review')).toBeHidden();

  await expect(dialog.getByTestId('new-message-template')).toHaveText(
    'From the template New Portal Message Notification',
  );
  const message = dialog.getByLabel('Message');
  await expect(message).not.toHaveValue('');
  await message.fill('A reminder about your invoice (fake).');
  await page.getByRole('dialog').getByRole('button', { name: 'Send Message' }).click();
  await expect(page.getByTestId('invoice-notice')).toHaveText('Reminder sent.');
});

test('M08: Communications uses the shared Campaign templates', async ({ page }) => {
  await page.goto(app('/communications'));
  await page.getByRole('button', { name: 'New Communication' }).click({ timeout: 60_000 });
  await page.getByRole('menuitem', { name: 'Use a Template' }).click();
  const list = page.getByTestId('template-picker');
  await expect(list).toContainText('Tax Deadline Reminder Campaign');
  await expect(list).toContainText('Monthly Tax & Business Newsletter');
});
