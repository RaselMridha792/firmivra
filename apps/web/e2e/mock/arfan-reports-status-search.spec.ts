import { expect, test } from '@playwright/test';

// Reports Review 3, Item 20: the report search finds the Status values the table shows.
// Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

// A fixed day: the mock's records are dated back from today, so early in a year or a month "This
// Year" and "This Month" would leave them out.
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date('2026-12-15T12:00:00-05:00')));

test('Search results finds a displayed status, whatever its case, and not from inside a word', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/tax_plan_savings`);
  const table = page.getByTestId('report-table');
  const search = table.getByPlaceholder('Search results...');
  const cells = table.locator('tbody tr');
  await expect(cells.first()).toBeVisible();

  for (const [typed, status] of [
    ['DRAFT', 'DRAFT'],
    ['draft', 'DRAFT'],
    ['in progress', 'IN_PROGRESS'],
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

  // From the start of a word: "raft" is not a Draft.
  await search.fill('raft');
  await expect(table).toContainText('No results');
});
