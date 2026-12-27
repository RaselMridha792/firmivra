import { expect, test } from '@playwright/test';

// Invoices Review 3 R16: what Invoice Defaults promise on screen. The saved invoice number prefix
// starts the next invoice's number ({prefix}{year}-0001 for a new prefix) and the hint shows that
// form; the Default memo starts a new invoice's Notes to Client and is printed on the invoice.
// Mock mode, as the firm's Owner, moving inside the app (a reload starts the mock over).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 180_000 });

test('a saved prefix numbers the next invoice; the Default memo is its printed note', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/settings/payments'));
  const prefix = page.getByLabel('Invoice number prefix');
  await expect(prefix).toHaveValue('INV-', { timeout: 60_000 });
  await prefix.fill('LVP-');
  const hint = page.getByText(/^New invoice numbers look like /);
  await expect(hint).toHaveText(
    /^New invoice numbers look like LVP-\d{4}-0001; invoices already issued keep theirs\.$/,
  );
  const year = /LVP-(\d{4})-0001/.exec(await hint.innerText())?.[1] ?? '';
  await page.getByLabel('Default memo').fill('Thank you for your business (fake memo).');
  await expect(
    page.getByText(
      'New invoices start with it as their Notes to Client, printed on the invoice, unless their template has its own memo; up to 500 characters.',
    ),
  ).toBeVisible();
  const actions = page.getByTestId('billing-actions');
  await actions.getByRole('button', { name: 'Save Changes' }).click();
  await expect(actions.getByRole('status')).toHaveText('Changes saved.');

  await page.getByRole('link', { name: 'Invoices & Payments' }).first().click();
  await page.getByRole('link', { name: 'Create Invoice' }).first().click();
  await expect(page.getByTestId('page-title')).toHaveText('Create Invoice', { timeout: 60_000 });
  await expect(page.getByLabel('Notes to Client')).toHaveValue(
    'Thank you for your business (fake memo).',
  );
  await page.getByLabel('Client *').selectOption({ label: 'Jamie Sample' });
  await page.getByLabel('Description 1 *').fill('Fake R16 prefix line');
  await page.getByLabel('Rate 1 *').fill('120');
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(page.getByTestId('page-title')).toHaveText(`LVP-${year}-0001`, {
    timeout: 60_000,
  });
  // Printed on the invoice the client gets (the preview is that copy).
  await page.getByRole('button', { name: 'Preview' }).click();
  const preview = page.getByRole('dialog');
  await expect(preview).toContainText('Thank you for your business (fake memo).');
  await expect(preview).toContainText(`LVP-${year}-0001`);
  await preview.getByRole('button', { name: /Close/ }).first().click();

  // The next one goes on from it; invoices made before keep their numbers.
  await page.getByTestId('invoice-detail').getByRole('link', { name: 'Duplicate' }).click();
  await expect(page.getByTestId('page-title')).toHaveText('Create Invoice', { timeout: 60_000 });
  await page.getByLabel('Notes to Client').fill('');
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(page.getByTestId('page-title')).toHaveText(`LVP-${year}-0002`, {
    timeout: 60_000,
  });
  await expect(page.getByTestId('invoice-detail')).not.toContainText(
    'Thank you for your business (fake memo).',
  );
  await page.getByRole('link', { name: 'Back to Invoices & Payments' }).click();
  await page.getByLabel('Search invoices').fill('INV-2026-0098');
  await expect(page.getByRole('link', { name: 'INV-2026-0098', exact: true })).toBeVisible();
});
