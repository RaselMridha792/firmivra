import { expect, type Page, test } from '@playwright/test';

// Invoices Review 3 R02: editing a sent invoice with nothing paid. Save Only and Save & Notify are
// two buttons; each one leaves the edit form and the invoice page says what was saved and whether
// the client was told; the private (internal) note is kept; the invoice keeps its number and its
// history; every problem is named by the buttons; an invoice with money on it is not editable.
// Mock mode as the Owner: invoice 1 (INV-2026-0101) is sent and unpaid, 6 is paid. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const invoice = (n: number) => `0199b6e1-0000-7000-8000-${String(n).padStart(12, '0')}`;

test.describe.configure({ timeout: 240_000 });

async function openEdit(page: Page) {
  await page.goto(app(`/invoices/${invoice(1)}/edit`));
  await expect(page.getByTestId('invoice-correction')).toBeVisible({ timeout: 60_000 });
}

test('Save Only keeps a private edit, tells the client nothing and says so', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openEdit(page);
  // Two separate actions, and no box to tick.
  await expect(page.getByRole('button', { name: 'Save Only' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save & Notify' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save Changes' })).toHaveCount(0);
  await expect(page.getByLabel('Send the updated invoice to the client')).toHaveCount(0);
  // Both notification controls off: the email box is cleared and Save Only notifies nobody.
  await page.getByLabel('Send email notification to client').uncheck();

  // Without a reason nothing is saved, and the problem is named by the buttons.
  await page.getByRole('button', { name: 'Save Only' }).click();
  const problems = page.getByTestId('invoice-save-errors');
  await expect(problems).toContainText('Nothing was saved yet');
  await expect(problems).toContainText('Reason for the change: Say why the invoice changes');
  await expect(page).toHaveURL(/\/edit$/);

  await page.getByLabel('Internal Note').fill('Fake private note for the team');
  await page.getByLabel('Reason for the change *').fill('Private note added (fake)');
  await page.getByRole('button', { name: 'Save Only' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoice(1)}$`), {
    timeout: 60_000,
  });
  await expect(page.getByTestId('invoice-notice')).toHaveText(
    'Changes saved. The client was not notified.',
  );
  // Same invoice, the private note is on it, and the history has the correction.
  await expect(page.getByTestId('page-title')).toHaveText('INV-2026-0101');
  await expect(page.getByTestId('invoice-detail')).toContainText('Fake private note for the team');
  await expect(page.getByTestId('invoice-history')).toContainText(
    'Invoice edited: Private note added (fake) (saved only, client not notified)',
  );
  // Opened again for editing, the stored note is in the form (it was saved, not only shown).
  await page.getByTestId('invoice-detail').getByRole('link', { name: 'Edit' }).click();
  await expect(page.getByLabel('Internal Note')).toHaveValue('Fake private note for the team', {
    timeout: 60_000,
  });
});

test('Save & Notify says where the update goes, then sends it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openEdit(page);
  const help = page.getByTestId('invoice-save-help');
  await page.getByLabel('Send email notification to client').check();
  await expect(help).toContainText('by email and in their portal');
  // Email off: a portal-only update never reads like an email.
  await page.getByLabel('Send email notification to client').uncheck();
  await expect(help).toContainText('in their portal only, because email is off for this invoice');

  await page.getByLabel('Reason for the change *').fill('Portal-only update (fake)');
  await page.getByRole('button', { name: 'Save & Notify' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoice(1)}$`), {
    timeout: 60_000,
  });
  await expect(page.getByTestId('invoice-notice')).toHaveText(
    'Changes saved. The updated invoice was sent to the client.',
  );
  await expect(page.getByTestId('invoice-history')).toContainText(
    'Invoice edited: Portal-only update (fake) (saved and sent to the client)',
  );
});

test('each problem is named with its field, and nothing is saved until it is fixed', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openEdit(page);
  await page.getByLabel('Reason for the change *').fill('Fake correction');
  await page.getByLabel('Qty 1 *').fill('0');
  await page.getByRole('button', { name: 'Save Only' }).click();
  const problems = page.getByTestId('invoice-save-errors');
  await expect(problems).toContainText('Line 1 quantity: Enter a quantity greater than zero');
  await expect(page).toHaveURL(/\/edit$/);
  await page.getByLabel('Qty 1 *').fill('1');
  await page.getByRole('button', { name: 'Save Only' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoice(1)}$`), {
    timeout: 60_000,
  });
});

test('a paid invoice cannot be opened for editing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app(`/invoices/${invoice(6)}/edit`));
  await expect(page.getByRole('alert').first()).toContainText('so it can no longer be changed', {
    timeout: 60_000,
  });
  await expect(page.getByRole('button', { name: 'Save Only' })).toHaveCount(0);
});

test('the two save buttons fit a phone (390 px)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEdit(page);
  await expect(page.getByRole('button', { name: 'Save Only' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save & Notify' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
