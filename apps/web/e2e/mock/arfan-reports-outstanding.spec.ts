import { expect, test } from '@playwright/test';

// Reports Review 3 R-N02: Outstanding Invoices shows the original total, the discount and what is
// left to pay, the discount counted once. Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

const cents = (s: string) => Math.round(Number(s.replace(/[^0-9.-]/g, '')) * 100);

test('Outstanding Invoices: original less discount less paid is the balance, on every row and in the totals (R-N02)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/outstanding-invoices`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Outstanding Invoices');
  const table = page.getByTestId('report-table');
  await expect(table.getByTestId('row-link').first()).toHaveText(/^INV-/);
  const heads = (await table.locator('thead th').allInnerTexts()).map((h) => h.trim());
  const at = (label: string) => {
    const i = heads.findIndex((h) => h.startsWith(label));
    expect(i, label).toBeGreaterThanOrEqual(0);
    return i;
  };
  const [original, discount, paid, balance] = [
    at('Original Invoice Total'),
    at('Discount'),
    at('Amount Paid'),
    at('Balance Due'),
  ];
  let discounted = 0;
  const rows = table.locator('tbody tr');
  for (let i = 0; i < (await rows.count()); i += 1) {
    const cells = (await rows.nth(i).locator('td, th').allInnerTexts()).map(cents);
    expect(cells[balance!]).toBe(cells[original!]! - cells[discount!]! - cells[paid!]!);
    expect(cells[balance!]).toBeGreaterThan(0);
    if (cells[discount!]! > 0) discounted += 1;
  }
  expect(discounted).toBeGreaterThan(0);

  // The totals reconcile the same way, and the Balance Due card has the same figure.
  const totals = await page.getByTestId('totals').innerText();
  const total = (label: string) =>
    cents(new RegExp(`${label}: (\\$[\\d,.]+)`).exec(totals.replace(/\s+/g, ' '))![1]!);
  expect(total('Balance Due')).toBe(
    total('Original Invoice Total') - total('Discount') - total('Amount Paid'),
  );
  const card = page
    .getByTestId('report-kpis')
    .getByRole('listitem')
    .filter({ hasText: 'Balance Due' });
  const shown = cents(/\$[\d,]+/.exec(await card.innerText())![0]);
  expect(Math.abs(shown - total('Balance Due'))).toBeLessThanOrEqual(50);
  await page.screenshot({ path: test.info().outputPath('outstanding.png'), fullPage: true });

  // Group By names what the ring shows, and changes it.
  const breakdown = page.getByTestId('report-breakdown');
  await expect(breakdown.getByLabel('Group by')).toHaveValue('agingBucket');
  await expect(breakdown).toContainText('91+ days');
  await breakdown.getByLabel('Group by').selectOption({ label: 'Client' });
  await expect(breakdown.getByLabel('Group by')).toHaveValue('client');
  await expect(breakdown).toContainText('Harris Retail');

  // AR Aging is the same money.
  await page.goto(`${base}/ar-aging`);
  await expect(page.getByTestId('totals')).toContainText(
    `$${(total('Balance Due') / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
  );
});
