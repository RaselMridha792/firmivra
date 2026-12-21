import { expect, test } from '@playwright/test';

// Audit Log Review 3 (firmivra-team #82) in mock mode, as an Owner. The mock firm is in
// America/New_York; the browser is in another zone. The mock's nine entries are 37 minutes apart,
// the newest 37 minutes before now, so at 1 PM EST on Nov 16 all of them are that day.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const NOW = new Date('2026-11-16T18:00:00.000Z');

test.use({ timezoneId: 'Asia/Dhaka' });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.setViewportSize({ width: 1440, height: 1000 });
});

const rowsOf = (page: import('@playwright/test').Page) =>
  page.getByRole('table', { name: 'Audit log' }).locator('tbody tr');

test('AL-R01: a verified signer by name, an Unverified visitor before verifying', async ({
  page,
}) => {
  await page.goto(app('/audit-log'));
  const rows = rowsOf(page);
  await expect(rows).toHaveCount(9);
  await expect(rows.filter({ hasText: 'esign.signer_signed' })).toContainText(
    'Jamie Sample (signer)',
  );
  await expect(rows.filter({ hasText: 'esign.signer_link_opened' })).toContainText(
    'Unverified visitor',
  );
  // System stays for automated events only: none of these is System.
  await expect(rows.filter({ hasText: 'esign.' }).filter({ hasText: 'System' })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('audit-log-desktop.png'), fullPage: true });
});

test('AL-R02: a rule links to its setup page; no link where the API gives none', async ({
  page,
}) => {
  await page.goto(app('/audit-log'));
  const rows = rowsOf(page);
  const rule = rows.filter({ hasText: 'compliance.rule_updated' });
  await expect(rule.getByTestId('audit-record-name')).toHaveText('S corporations file Form 1120-S');
  await expect(rule.getByRole('link', { name: 'Open compliance rule' }).first()).toHaveAttribute(
    'href',
    '/compliance/recurring/new?tab=rules&rule=0199b6f1-0000-7000-8000-0000000000d1',
  );
  // A gone record and a record the API does not link (a portal account) have none.
  for (const action of ['membership.invited', 'client_account.approved']) {
    await expect(rows.filter({ hasText: action }).getByTestId('audit-record-link')).toHaveCount(0);
  }
});

test('AL-R03: Day, Week, Month and Year beside a custom range, with the interval and zone', async ({
  page,
}) => {
  await page.goto(app('/audit-log'));
  const interval = page.getByTestId('audit-interval');
  await expect(interval).toHaveText(
    'Showing the last 30 days (the default view, not how long entries are kept) · America/New_York',
  );
  const rows = rowsOf(page);
  await page.getByRole('button', { name: 'Day', exact: true }).click();
  await expect(interval).toHaveText('Showing Nov 16, 2026 · America/New_York');
  await expect(page.getByRole('button', { name: 'Day', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(rows).toHaveCount(9);
  await expect(page.getByTestId('audit-active-filter')).toHaveText(/Date: Day, Nov 16, 2026/);
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(interval).toHaveText('Showing Nov 10, 2026 – Nov 16, 2026 · America/New_York');
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(interval).toHaveText('Showing Oct 17, 2026 – Nov 16, 2026 · America/New_York');
  await page.getByRole('button', { name: 'Year', exact: true }).click();
  await expect(interval).toHaveText('Showing Nov 17, 2025 – Nov 16, 2026 · America/New_York');
  // The address keeps the choice: a reload shows the same interval.
  await expect(page).toHaveURL(/range=year/);
  await page.reload();
  await expect(page.getByTestId('audit-interval')).toHaveText(
    'Showing Nov 17, 2025 – Nov 16, 2026 · America/New_York',
  );
  await page.getByRole('button', { name: 'Custom date range' }).click();
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('2025-11-17');
  await expect(page.getByLabel('To', { exact: true })).toHaveValue('2026-11-16');
});

test('AL-R04: Employee / Actor, and a client found by name, email or phone', async ({ page }) => {
  await page.goto(app('/audit-log'));
  await expect(page.getByLabel('Employee / Actor')).toBeVisible();
  await expect(page.getByLabel('Person', { exact: true })).toHaveCount(0);
  await page.getByTestId('audit-client-search').fill('Jamie');
  await page.getByRole('listbox', { name: 'Matching clients' }).getByText('Jamie Sample').click();
  await expect(page.getByTestId('audit-client-chosen')).toHaveText('Jamie Sample');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  const rows = rowsOf(page);
  await expect(rows).toHaveCount(4);
  await expect(page.getByTestId('audit-total')).toHaveText('4 matching entries');
  await expect(page.getByTestId('audit-active-filter')).toHaveText('Client: Jamie Sample');
  // No contact details in the rows.
  await expect(page.getByRole('table', { name: 'Audit log' })).not.toContainText('@');
  // The chip takes the filter away again.
  await page.getByRole('button', { name: 'Remove Client: Jamie Sample' }).click();
  await expect(rows).toHaveCount(9);
});

test('AL-R04: a reload or a shared link names the client from the log, never opening the client', async ({
  page,
}) => {
  // Every mock call this page load makes (lib/mock.ts MOCK_CALLS_KEY), fresh on each load.
  await page.addInitScript(() => window.sessionStorage.setItem('fv-mock-calls', ''));
  const calls = () =>
    page.evaluate(() => (window.sessionStorage.getItem('fv-mock-calls') ?? '').split(','));
  const named = async () => {
    await expect(page.getByTestId('audit-active-filter')).toHaveText('Client: Jamie Sample');
    await expect(page.getByTestId('audit-client-chosen')).toHaveText('Jamie Sample');
    await expect(rowsOf(page)).toHaveCount(4);
    const made = await calls();
    expect(made).toContain('auditLog.list');
    // Opening the client would write a client.viewed entry into the firm's log.
    expect(made).not.toContain('clients.get');
  };

  // Chosen by search, then the page is reloaded: the name is gone from the screen's state.
  await page.goto(app('/audit-log'));
  await page.getByTestId('audit-client-search').fill('Jamie');
  await page.getByRole('listbox', { name: 'Matching clients' }).getByText('Jamie Sample').click();
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/clientId=0199b6a1-0000-7000-8000-000000000001/);
  await page.reload();
  await named();

  // A shared link, opened fresh.
  await page.goto(app('/audit-log?clientId=0199b6a1-0000-7000-8000-000000000001'));
  await named();
});

test('AL-R04: the client search waits for a pause in typing', async ({ page }) => {
  await page.addInitScript(() => window.sessionStorage.setItem('fv-mock-calls', ''));
  await page.goto(app('/audit-log'));
  await expect(page.getByTestId('audit-client-search')).toHaveAttribute('role', 'combobox');
  await page.getByTestId('audit-client-search').pressSequentially('Jamie Sample', { delay: 40 });
  await expect(
    page.getByRole('listbox', { name: 'Matching clients' }).getByText('Jamie Sample'),
  ).toBeVisible();
  // One search for the whole name, not one per key (each is a clients.listed entry in the log).
  const made = await page.evaluate(() =>
    (window.sessionStorage.getItem('fv-mock-calls') ?? '').split(','),
  );
  expect(made.filter((c) => c === 'clients.list')).toHaveLength(1);
});

test('rollout compatibility: infer missing outcomes and hide a missing total', async ({ page }) => {
  await page.goto(app('/audit-log?action=access.'));
  const rows = rowsOf(page);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Denied');
  await expect(page.getByTestId('audit-total')).toHaveCount(0);
  await rows.first().getByText('Details', { exact: true }).click();
  await expect(rows.first().getByTestId('audit-outcome')).toHaveText('Denied');
});

test('export cap: show how many filtered entries remain after the 10,000-row download', async ({
  page,
}) => {
  await page.goto(app('/audit-log?action=mock.exportcap.'));
  await expect(page.getByTestId('audit-total')).toHaveText('12,345 matching entries');
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('audit-export').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('audit-log.csv');
  await expect(page.getByTestId('audit-export-result')).toHaveText(
    'Downloaded 10,000 of 12,345 entries.',
  );
});

test('page restore: Back returns to page two when more than one page exists', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app('/audit-log?action=mock.history.'));
  const entries = page.getByTestId('audit-mobile-entry');
  await expect(entries).toHaveCount(50);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(entries).toHaveCount(5);
  await entries.first().getByTestId('audit-record-link').first().click();
  await expect(page).toHaveURL(/\/compliance\/recurring\/new\?tab=rules&rule=/);
  await page.goBack();
  await expect(page).toHaveURL(/action=mock\.history\./);
  await expect(entries).toHaveCount(5);
  await expect(entries.first()).toContainText('mock.history.page_viewed');
  await page.screenshot({
    path: test.info().outputPath('audit-log-mobile-page-two.png'),
    fullPage: true,
  });
});

test('AL-R05: filters first, More filters, active filters, total, export label, details in place', async ({
  page,
}) => {
  await page.goto(app('/audit-log'));
  const more = page.getByRole('button', { name: 'More filters' });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByLabel('Action', { exact: true })).toBeHidden();
  await expect(page.getByTestId('audit-total')).toHaveText('9 matching entries');
  await expect(page.getByTestId('audit-export')).toHaveText('Export filtered results');
  await more.click();
  await page.getByLabel('Action', { exact: true }).fill('esign.');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  const rows = rowsOf(page);
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId('audit-total')).toHaveText('2 matching entries');
  await expect(page.getByTestId('audit-active-filter')).toHaveText('Action: esign.');

  // Details open and close in place: the filters, the page and the scroll stay.
  await page.evaluate(() => window.scrollTo({ top: 200, behavior: 'instant' }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const scrolled = await page.evaluate(() => window.scrollY);
  const first = rows.first();
  await first.getByText('Details', { exact: true }).click();
  await expect(first.getByTestId('audit-outcome')).toHaveText('Completed');
  await first.getByText('Details', { exact: true }).click();
  await expect(rows).toHaveCount(2);
  await expect(page).toHaveURL(/action=esign\./);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);

  // Opening a record and coming back keeps the filters.
  await page.goto(app('/audit-log?action=compliance.'));
  await rowsOf(page).first().getByRole('link', { name: 'Open compliance rule' }).first().click();
  await expect(page).toHaveURL(/\/compliance\/recurring\/new\?tab=rules&rule=/);
  await expect(page.getByTestId('linked-rule')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/action=compliance\./);
  await expect(page.getByTestId('audit-active-filter')).toHaveText('Action: compliance.');
  await expect(rowsOf(page)).toHaveCount(1);
});

test('AL-R12: the retention period, apart from the 30-day default view', async ({ page }) => {
  await page.goto(app('/audit-log'));
  await expect(page.getByTestId('audit-retention')).toHaveText(
    "Entries are kept for 7 years under Firmivra's audit retention policy, and the app cannot change or remove one.",
  );
});

test('390px: the filters and entries fit without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app('/audit-log'));
  await expect(page.getByTestId('audit-mobile-entry')).toHaveCount(9);
  await page.getByRole('button', { name: 'More filters' }).click();
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(page.getByTestId('audit-active-filter')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
});
