import { expect, test } from '@playwright/test';

// Reports Review 3 R04: AR Aging, what clients still owe by days past the due date. Synthetic
// data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;
const BUCKETS = ['Current', '1-30 days', '31-60 days', '61-90 days', '91+ days'];

const cents = (s: string) => Math.round(Number(s.replace(/[^0-9.-]/g, '')) * 100);

test('AR Aging shows each bucket in order, reconciles, and says it ages from the due date (R04)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/ar-aging`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('AR Aging');
  await expect(page.getByText(/aged from each invoice’s due date/)).toBeVisible();

  const table = page.getByTestId('report-table');
  const rows = table.locator('tbody tr');
  await expect(rows).toHaveCount(BUCKETS.length);
  await expect(table.locator('thead')).toContainText('Balance Due');
  let owed = 0;
  for (const [i, bucket] of BUCKETS.entries()) {
    const cells = await rows.nth(i).locator('td, th').allInnerTexts();
    expect(cells[0]).toContain(bucket);
    const [balance, total, paid] = cells.slice(1, 4).map(cents);
    expect(balance).toBe(total! - paid!);
    owed += balance!;
  }
  // The totals row is the buckets' sum.
  const totals = (await page.getByTestId('totals').innerText()).match(/\$[\d,]+(\.\d{2})?/g) ?? [];
  expect(totals.map(cents)).toContain(owed);

  // It is as of today: no date range or comparison to set, and no chart over time.
  const filters = page.getByTestId('report-filters');
  await expect(filters.getByLabel('Date Range')).toBeDisabled();
  await expect(filters.getByLabel('Compare To')).toBeDisabled();
  await expect(page.getByTestId('filters-off')).toContainText('no date to range by');
  await expect(page.getByTestId('report-chart')).toHaveCount(0);
  await expect(page.getByTestId('quick-range')).toHaveCount(0);
  await expect(page.getByLabel('Show comparison period')).toHaveCount(0);
  await expect(page.getByTestId('report-breakdown')).toContainText('91+ days');
  // The ring's middle is the Balance Due card's figure.
  const card = page
    .getByTestId('report-kpis')
    .getByRole('listitem')
    .filter({ hasText: 'Balance Due' });
  const shown = /\$[\d,]+/.exec(await card.innerText())![0];
  await expect(page.getByTestId('report-breakdown')).toContainText(shown);
  await page.screenshot({ path: test.info().outputPath('ar-aging.png'), fullPage: true });
});

test('AR Aging fits a phone (R04)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/ar-aging`);
  await expect(page.getByTestId('report-table')).toContainText('91+ days');
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wide).toBeLessThanOrEqual(0);
  await page.screenshot({ path: test.info().outputPath('ar-aging-phone.png'), fullPage: true });
});
