import { expect, test } from '@playwright/test';

// Reports Review 3, Item 20: the report search finds the Status values the table shows.
// Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

test('Search results finds a displayed status, whatever its case, and a paid search leaves Unpaid out', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/unpaid-invoices`);
  const table = page.getByTestId('report-table');
  const search = table.getByPlaceholder('Search results...');
  const cells = table.locator('tbody tr');
  await expect(cells.first()).toBeVisible();

  for (const [typed, status] of [
    ['OVERDUE', 'Overdue'],
    ['partial', 'Partial'],
    ['Unpaid', 'Unpaid'],
  ] as const) {
    await search.fill(typed);
    // Every row left has that status, and there is at least one.
    await expect
      .poll(async () => {
        const rows = await cells.allInnerTexts();
        return (
          rows.length > 0 && rows.every((r) => r.split(/[\t\n]+/).some((c) => c.trim() === status))
        );
      })
      .toBe(true);
  }

  // These invoices all have a balance: "paid" must not bring back the Unpaid ones.
  await search.fill('paid');
  await expect(table).toContainText('No results');
});
