import { expect, type Page, test } from '@playwright/test';

// Invoices Review 3 R16: the remaining settings and form controls. Invoice Defaults' terms are
// saved, reset to the default, and a new invoice starts from what is saved; Notes to Client, the
// Internal Note and Assigned Staff come back on Edit after Save Draft; Duplicate makes a new
// invoice with its own number and the same lines, and leaves the original as it was. Mock mode,
// as the firm's Owner (no reloads, so the mock keeps what was saved). Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 180_000 });

const toCreate = async (page: Page) => {
  await page.getByRole('link', { name: 'Invoices & Payments' }).first().click();
  await page.getByRole('link', { name: 'Create Invoice' }).first().click();
  await expect(page.getByTestId('page-title')).toHaveText('Create Invoice', { timeout: 60_000 });
};

test('Invoice Defaults: saved terms start a new invoice, and Reset brings back Net 14', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/payments'));
  const terms = page.getByLabel('Default payment terms');
  await expect(terms).toHaveValue('net_14', { timeout: 60_000 });
  await terms.selectOption('net_30');
  const actions = page.getByTestId('billing-actions');
  await actions.getByRole('button', { name: 'Save Changes' }).click();
  await expect(actions.getByRole('status')).toHaveText('Changes saved.');
  await toCreate(page);
  await expect(page.getByLabel('Payment Terms')).toHaveValue('net_30');

  // Back in the app (a reload would start the mock over): the saved terms are still there.
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(/\/settings\/payments$/);
  await expect(page.getByLabel('Default payment terms')).toHaveValue('net_30', { timeout: 60_000 });
  await page
    .getByTestId('billing-actions')
    .getByRole('button', { name: 'Reset to Default' })
    .click();
  await page
    .getByRole('dialog', { name: 'Reset billing settings to default?' })
    .getByRole('button', { name: 'Reset' })
    .click();
  await expect(page.getByTestId('billing-actions').getByRole('status')).toHaveText(
    'Settings reset to default.',
  );
  await expect(page.getByLabel('Default payment terms')).toHaveValue('net_14');
});

test('notes and Assigned Staff come back on Edit; Duplicate copies the lines under a new number', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/invoices/new'));
  await expect(page.getByTestId('page-title')).toHaveText('Create Invoice', { timeout: 60_000 });
  await page.getByLabel('Client *').selectOption({ label: 'Jamie Sample' });
  await page.getByLabel('Description 1 *').fill('Custom: extra consultation (fake R16)');
  await page.getByLabel('Rate 1 *').fill('150');
  await page.getByLabel('Notes to Client').fill('Thank you (fake R16).');
  await page.getByLabel('Internal Note').fill('Internal only (fake R16).');
  const staff = page.getByLabel('Assigned Staff');
  await staff.selectOption({ index: 1 });
  const chosen = await staff.inputValue();
  await page.getByRole('button', { name: 'Save Draft' }).click();
  const title = page.getByTestId('page-title');
  await expect(title).toHaveText(/^INV-/, { timeout: 60_000 });
  const original = (await title.innerText()).trim();

  await page.getByTestId('invoice-detail').getByRole('link', { name: 'Edit' }).click();
  await expect(page.getByTestId('page-title')).toHaveText('Edit Invoice', { timeout: 60_000 });
  await expect(page.getByLabel('Notes to Client')).toHaveValue('Thank you (fake R16).');
  await expect(page.getByLabel('Internal Note')).toHaveValue('Internal only (fake R16).');
  await expect(page.getByLabel('Assigned Staff')).toHaveValue(chosen);
  await expect(page.getByLabel('Description 1 *')).toHaveValue(
    'Custom: extra consultation (fake R16)',
  );
  await page.getByRole('link', { name: 'Cancel' }).click();

  await page.getByTestId('invoice-detail').getByRole('link', { name: 'Duplicate' }).click();
  await expect(page.getByTestId('page-title')).toHaveText('Create Invoice', { timeout: 60_000 });
  await expect(page.getByLabel('Description 1 *')).toHaveValue(
    'Custom: extra consultation (fake R16)',
  );
  await expect(page.getByLabel('Rate 1 *')).toHaveValue(/^150(\.00)?$/);
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(title).toHaveText(/^INV-/, { timeout: 60_000 });
  await expect(title).not.toHaveText(original);

  // The original is still there, unchanged.
  await page.getByRole('link', { name: 'Back to Invoices & Payments' }).click();
  await page.getByLabel('Search invoices').fill(original);
  await page.getByRole('link', { name: original }).click();
  await expect(page.getByTestId('page-title')).toHaveText(original, { timeout: 60_000 });
  await expect(page.getByTestId('invoice-detail')).toContainText(
    'Custom: extra consultation (fake R16)',
  );
});
