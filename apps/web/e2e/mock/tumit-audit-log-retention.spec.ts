import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// Audit Log Review 3 (firmivra-team #82), AL-R12 in mock mode, as an Owner: the retention period
// is not the 30-day default view, and older retained entries (the mock keeps one 400 days old and
// one 1,100 days old) are read with a custom date range, in the list and the export. The mock
// firm is in America/New_York; the browser is in another zone.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const NOW = new Date('2026-11-16T18:00:00.000Z');
const OLD_ID = '0199b6d3-0000-7000-8000-000000000201';
const OLDER_ID = '0199b6d3-0000-7000-8000-000000000202';

test.use({ timezoneId: 'Asia/Dhaka' });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.setViewportSize({ width: 1440, height: 1000 });
});

const rowsOf = (page: import('@playwright/test').Page) =>
  page.getByRole('table', { name: 'Audit log' }).locator('tbody tr');

async function customRange(page: import('@playwright/test').Page, from: string, to: string) {
  await page.getByRole('button', { name: 'Custom date range' }).click();
  await page.getByLabel('From', { exact: true }).fill(from);
  await page.getByLabel('To', { exact: true }).fill(to);
  await page.getByRole('button', { name: 'Apply filters' }).click();
}

test('AL-R12: the retention period and how to reach older entries, apart from the default view', async ({
  page,
}) => {
  await page.goto(app('/audit-log'));
  await expect(page.getByTestId('audit-retention')).toHaveText(
    "Entries are kept for 7 years under Firmivra's audit retention policy, and the app cannot change or remove one.",
  );
  await expect(page.getByTestId('audit-retention-older')).toHaveText(
    'To read older entries, choose Custom date range: any dates in the last 7 years, up to 366 days at a time.',
  );
  // The default view (and the Year shortcut) end before the retained entries.
  const rows = rowsOf(page);
  await expect(rows).toHaveCount(9);
  await expect(page.getByTestId('audit-total')).toHaveText('9 matching entries');
  await page.getByRole('button', { name: 'Year', exact: true }).click();
  await expect(rows).toHaveCount(9);
  await expect(rows.filter({ hasText: 'client.updated' })).toHaveCount(0);
});

test('AL-R12: an Owner reads entries from 400 and 1,100 days ago with a custom date range', async ({
  page,
}) => {
  await page.goto(app('/audit-log'));
  const rows = rowsOf(page);
  await expect(rows).toHaveCount(9);

  await customRange(page, '2025-10-01', '2025-10-31');
  await expect(page.getByTestId('audit-interval')).toHaveText(
    'Showing Oct 1, 2025 – Oct 31, 2025 · America/New_York',
  );
  await expect(rows).toHaveCount(1);
  await expect(page.getByTestId('audit-total')).toHaveText('1 matching entry');
  await expect(rows.first()).toContainText('client.updated');
  await expect(rows.first()).toContainText('Oct 12, 2025');
  await rows.first().getByText('Details', { exact: true }).click();
  await expect(rows.first().getByTestId('audit-outcome')).toHaveText('Completed');

  // The export holds the same retained entry, with its id.
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('audit-export').click();
  const csv = readFileSync((await (await downloadPromise).path())!, 'utf8');
  expect(csv).toContain(OLD_ID);
  expect(csv).not.toContain(OLDER_ID);

  // Three years back: another range, the older entry.
  await customRange(page, '2023-11-01', '2023-11-30');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('client.created');
  await expect(rows.first()).toContainText('Nov 12, 2023');
  await expect(page).toHaveURL(/from=2023-11-01/);
  // The address keeps the range: a reload reads the same old entry.
  await page.reload();
  await expect(rowsOf(page)).toHaveCount(1);
  await expect(rowsOf(page).first()).toContainText('client.created');
});

test('AL-R12: one read covers at most 366 days, and says so', async ({ page }) => {
  await page.goto(app('/audit-log'));
  await customRange(page, '2023-01-01', '2026-11-16');
  await expect(page.getByText('Use a range of at most 366 days')).toBeVisible();
  await expect(rowsOf(page)).toHaveCount(9);
});

test('AL-R12: the interval names the dates shown, never typed ones not applied or refused', async ({
  page,
}) => {
  await page.goto(app('/audit-log'));
  await expect(rowsOf(page)).toHaveCount(9);
  const interval = page.getByTestId('audit-interval');
  await page.getByRole('button', { name: 'Custom date range' }).click();
  await page.getByLabel('From', { exact: true }).fill('2023-01-01');
  await page.getByLabel('To', { exact: true }).fill('2026-11-16');
  await expect(interval).toContainText('Showing the last 30 days');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByText('Use a range of at most 366 days')).toBeVisible();
  await expect(interval).toContainText('Showing the last 30 days');
  await expect(rowsOf(page)).toHaveCount(9);
});

test('a page kept from another sign-in in this tab opens the first page, not an error', async ({
  page,
}) => {
  // Page cursors are signed for one reader: the API refuses another's (400).
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    sessionStorage.setItem(
      'fv-audit-log-pages',
      JSON.stringify({ address: '', cursors: ['another-readers-cursor'] }),
    );
  });
  await page.goto(app('/audit-log'));
  await expect(rowsOf(page)).toHaveCount(9);
});

test('AL-R12 at 390px: an older entry by custom date range, without sideways scrolling', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app('/audit-log'));
  await expect(page.getByTestId('audit-retention-older')).toBeVisible();
  await customRange(page, '2025-10-01', '2025-10-31');
  const entries = page.getByTestId('audit-mobile-entry');
  await expect(entries).toHaveCount(1);
  await expect(entries.first()).toContainText('client.updated');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
});
