import { expect, type Page, test } from '@playwright/test';

// Invoices Review 3 R11: a task made from an invoice (Create Task) keeps a link to that invoice:
// the form shows it, the saved task's Related To opens the invoice, and Edit reopens with it.
// Mock mode as the Owner; INV-2026-0101 is Jamie Sample's open invoice (mocks/invoices.ts). The
// mock keeps its data in the page, so the test moves between pages by their links. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const INVOICE = '0199b6e1-0000-7000-8000-000000000001';
const CLIENT = '0199b6a1-0000-7000-8000-000000000001';

test.describe.configure({ timeout: 240_000 });

function dueDateAfter(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

async function chooseType(page: Page, name: string) {
  await page.getByLabel('Task type').click();
  await page
    .getByRole('listbox', { name: 'Task types' })
    .getByRole('option', { name, exact: true })
    .click();
}

test('Create Task on an invoice opens the form with a link to that invoice', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  await page.getByRole('button', { name: 'Actions for INV-2026-0101' }).click({ timeout: 60_000 });
  await page.getByRole('menuitem', { name: 'Create Task' }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/new\\?.*invoiceId=${INVOICE}`), {
    timeout: 60_000,
  });
  await expect(page.getByLabel('Task Name *')).toHaveValue('Follow up on INV-2026-0101', {
    timeout: 60_000,
  });
  const link = page.getByTestId('task-invoice');
  await expect(link.getByRole('link', { name: 'INV-2026-0101' })).toHaveAttribute(
    'href',
    `/invoices/${INVOICE}`,
  );
});

test('the saved task keeps the invoice link, opens the invoice, and Edit reopens with it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app(`/tasks/new?clientId=${CLIENT}&invoice=INV-2026-0101&invoiceId=${INVOICE}`));
  await expect(page.getByLabel('Task Name *')).toHaveValue('Follow up on INV-2026-0101', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('task-invoice')).toContainText('INV-2026-0101');
  await chooseType(page, 'Tax Preparation');
  await page.getByLabel('Assigned to').selectOption({ index: 1 });
  await page.locator('#tf-due').fill(dueDateAfter(30));
  await page.getByRole('button', { name: 'Save Task' }).click();

  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  const related = page.getByTestId('related-to');
  await expect(related.getByRole('link', { name: 'Invoice INV-2026-0101' })).toBeVisible({
    timeout: 60_000,
  });

  // Edit reopens with the link, and Save Changes keeps it.
  await page.getByRole('link', { name: 'Edit' }).first().click();
  await expect(page.getByTestId('task-invoice')).toContainText('INV-2026-0101', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await related.getByRole('link', { name: 'Invoice INV-2026-0101' }).click({ timeout: 60_000 });
  await expect(page).toHaveURL(new RegExp(`/invoices/${INVOICE}`), { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: /INV-2026-0101/ }).first()).toBeVisible({
    timeout: 60_000,
  });
});

test('Remove takes the link off before saving, and the form fits 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app(`/tasks/new?clientId=${CLIENT}&invoice=INV-2026-0101&invoiceId=${INVOICE}`));
  const link = page.getByTestId('task-invoice');
  await expect(link).toContainText('INV-2026-0101', { timeout: 60_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await link.getByRole('button', { name: 'Remove the link to INV-2026-0101' }).click();
  await expect(page.getByTestId('task-invoice')).toHaveCount(0);
});
