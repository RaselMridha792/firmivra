import { expect, test } from '@playwright/test';

// Client Portal Review 3 R10: Receipts & Invoices' Status filter has "Overdue", and each choice
// lists only rows that show that status: an invoice past its due date shows "Overdue", so it is
// under Overdue and not under Due Soon. Mock mode (mocks/invoices.ts: INV-2026-0098 is past due).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const invoices = `http://portal.localhost:${port}/lvp/invoices`;

test('Overdue lists only overdue invoices, and Due Soon none of them', async ({ page }) => {
  await page.goto(invoices);
  const current = page.getByRole('table', { name: 'Current invoices' });
  await expect(current).toContainText('INV-2026-0098', { timeout: 60_000 });
  await expect(current.getByRole('row').filter({ hasText: 'INV-2026-0098' })).toContainText(
    'Overdue',
  );

  await page.getByLabel('Status').selectOption('OVERDUE');
  await expect(current).toContainText('INV-2026-0098');
  await expect(current).not.toContainText('INV-2026-0101');
  const rows = current.getByRole('row').filter({ hasText: 'INV-' });
  for (const row of await rows.all()) await expect(row).toContainText('Overdue');

  await page.getByLabel('Status').selectOption('DUE_SOON');
  await expect(current).not.toContainText('INV-2026-0098');
  await expect(current).not.toContainText('Overdue');

  await page.getByLabel('Status').selectOption('');
  await expect(current).toContainText('INV-2026-0098');
  await expect(current).toContainText('INV-2026-0101');
});
