import { expect, type Page, test } from '@playwright/test';

// Invoices Review 3 R01: one invoice has the same due state in the firm's Invoices and in the
// client portal: Due Soon 7 to 2 days before the due date, Due Tomorrow, Due Today, and Overdue
// from the next midnight on the firm's calendar. Mock mode: INV-2026-0102 is due four days after
// the day the page first loads, so the clock is set, the page loads, and the clock moves on.
// A fixed clock: nothing here depends on the day or the hour the spec runs. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

const NUMBER = 'INV-2026-0102';
/** Midday in New York (the mock firm's zone), and the same hour `days` later. */
const at = (days: number) => new Date(Date.UTC(2026, 5, 10 + days, 16, 0, 0));

/** The portal's list with the invoice due in four days, then `days` later (no reload). */
async function portalAfter(page: Page, days: number) {
  await page.clock.setFixedTime(at(0));
  await page.goto(portal('/lvp/invoices'));
  const current = page.getByRole('table', { name: 'Current invoices' });
  await expect(current).toContainText(NUMBER, { timeout: 60_000 });
  await page.clock.setFixedTime(at(days));
  // A new list request, answered on the new day.
  await page.getByLabel('Show').selectOption('DUE');
  return current.getByRole('row').filter({ hasText: NUMBER });
}

/** The firm's invoice page for the same invoice, `days` after its list first loaded. */
async function firmAfter(page: Page, days: number) {
  await page.clock.setFixedTime(at(0));
  await page.goto(app('/invoices'));
  await page.getByLabel('Search invoices').fill('0102');
  const row = page.getByTestId('invoice-row').filter({ hasText: NUMBER });
  await expect(row).toBeVisible({ timeout: 60_000 });
  await page.clock.setFixedTime(at(days));
  await row.getByRole('link', { name: NUMBER }).click();
  await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]{36}/, { timeout: 60_000 });
  return page.getByTestId('invoice-detail-status');
}

const CASES: [days: number, label: string, value: string][] = [
  [0, 'Due Soon', 'DUE_SOON'],
  [2, 'Due Soon', 'DUE_SOON'],
  [3, 'Due Tomorrow', 'DUE_TOMORROW'],
  [4, 'Due Today', 'DUE_TODAY'],
  [5, 'Overdue', 'OVERDUE'],
];

for (const [days, label, value] of CASES) {
  test(`${4 - days} days to the due date: "${label}" for the client and for the firm`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 1000 });

    const mine = await portalAfter(page, days);
    await expect(mine).toContainText(label, { timeout: 60_000 });
    // The Status filter lists it under the status it shows, and under no other due state.
    const status = page.getByLabel('Status');
    await expect(status.locator('option')).toHaveText([
      'All Statuses',
      'Pending',
      'Due Soon',
      'Due Tomorrow',
      'Due Today',
      'Overdue',
      'Paid',
      'Upcoming',
      'Canceled',
    ]);
    await status.selectOption(value);
    await expect(mine).toBeVisible();
    for (const [, , other] of CASES) {
      if (other === value) continue;
      await status.selectOption(other);
      await expect(mine).toHaveCount(0);
    }
    await status.selectOption('');
    // The invoice's own page says the same.
    await mine.getByRole('link', { name: NUMBER, exact: true }).click();
    await expect(page.getByRole('heading', { name: `Invoice ${NUMBER}` })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByTestId('invoice-status')).toHaveText(label);

    const firm = await firmAfter(page, days);
    await expect(firm).toContainText(label, { timeout: 60_000 });
  });
}

test('a paid or canceled invoice is never in a due bucket', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.clock.setFixedTime(at(0));
  await page.goto(portal('/lvp/invoices'));
  const past = page.getByRole('table', { name: 'Past invoices' });
  await expect(past).toContainText('INV-2026-0081', { timeout: 60_000 });
  const status = page.getByLabel('Status');
  for (const value of ['DUE_SOON', 'DUE_TOMORROW', 'DUE_TODAY', 'OVERDUE']) {
    await status.selectOption(value);
    await expect(past.getByRole('row').filter({ hasText: 'INV-' })).toHaveCount(0);
  }
  await status.selectOption('PAID');
  const rows = past.getByRole('row').filter({ hasText: 'INV-' });
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all()) {
    await expect(row).toContainText('Paid');
    await expect(row).not.toContainText(/Overdue|Due Soon|Due Today|Due Tomorrow/);
  }
});

test('the status fits a phone (390 px)', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const mine = await portalAfter(page, 5);
  await expect(mine.first()).toContainText('Overdue', { timeout: 60_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
