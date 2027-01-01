// Payroll Review 3 F01/B03 (Provider sync) and F09/B02/B03 (Completed runs), firmivra-team #92:
// what the last sync brought and could not place, Match Worker, runs imported from the provider,
// Compare with Provider, and what QuickBooks Payroll does not share. Mock mode, synthetic data:
// Davis Consulting is the QuickBooks Payroll client (mocks/payroll-provider.ts), Turner Group
// (ADP) has synced, Walker Properties holds the Paychex company that Thompson Holdings also chose,
// Green Leaf's provider has no connector and Jordan Services' is not connected.
// PAYROLL_SYNC_SHOTS=<folder> saves a desktop and a 390 px picture of each state.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const client = (n: number) => `0199c0f0-9c00-7000-8000-00000000000${n}`;
const [GREEN, TURNER, DAVIS, JORDAN, THOMPSON] = [1, 2, 3, 5, 7].map(client) as [
  string,
  string,
  string,
  string,
  string,
];

test.use({ viewport: { width: 1440, height: 1100 } });

const SHOTS = process.env['PAYROLL_SYNC_SHOTS'];
/** Nothing makes the page scroll sideways at 390 px; a picture there and at desktop width. */
async function shoot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-${name}.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-${name}.png`, fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1440, height: 1100 });
}

/** Opens a client's tab with these mock settings (sessionStorage keys, before the page loads). */
async function open(page: Page, id: string, settings: Record<string, string> = {}, tab = 'sync') {
  await page.addInitScript((all) => {
    for (const [key, value] of Object.entries(all)) {
      if (window.sessionStorage.getItem(key) === null) window.sessionStorage.setItem(key, value);
    }
  }, settings);
  await page.goto(`${app}/payroll/clients/${id}?tab=${tab}`);
  await expect(page.getByTestId('client-title')).not.toHaveText('Payroll client', {
    timeout: 60_000,
  });
}
const after = (start: string) => ({ 'fv-mock-payroll-sync': start });
const problem = (page: Page, text: string) =>
  page.getByTestId('sync-problem').filter({ hasText: text });

test('F01/B03: a sync with open records says what, when, how and each record left out', async ({
  page,
}) => {
  await open(page, DAVIS, after('partial'));
  await expect(page.getByTestId('sync-status')).toHaveText('Completed with open records');
  const facts = page.getByTestId('sync-facts');
  await expect(facts).toContainText('By hand, by your team');
  await expect(facts).toContainText(/Synced[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}/);
  await expect(facts).toContainText('Could not be placed4');
  await expect(page.getByTestId('sync-problem')).toHaveCount(4);
  // Match Worker only where the API says it can be settled so.
  await expect(page.getByRole('button', { name: /^Match Worker / })).toHaveCount(1);
  await expect(problem(page, 'worker ID 1077').getByRole('button')).toHaveCount(0);
  await expect(problem(page, 'payroll ID 5833').getByRole('link')).toHaveCount(0);
  await shoot(page, 'partial');
  await problem(page, 'payroll ID 5801')
    .getByRole('link', { name: /^Open run / })
    .click();
  await expect(page.getByTestId('run-title')).toHaveText('Davis Consulting');
});

test('F01/B03: Match Worker asks first, then the next sync brings the worker and their payroll', async ({
  page,
}) => {
  await open(page, DAVIS, after('partial'));
  const row = problem(page, 'worker ID 1042');
  await row.getByRole('button', { name: /^Match Worker / }).click();
  const dialog = page.getByRole('dialog', { name: 'Match Worker' });
  await expect(dialog).toContainText('Two people can share a name.');
  await expect(dialog).toContainText('1042');
  await shoot(page, 'match-dialog');
  // Cancel changes nothing.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.getByText('Matched', { exact: true })).toHaveCount(0);

  await row.getByRole('button', { name: /^Match Worker / }).click();
  await dialog.getByRole('button', { name: 'Yes, Same Person' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.getByText('Matched', { exact: true })).toBeVisible();
  await expect(page.getByTestId('matched-note')).toContainText('Sync again');
  await shoot(page, 'matched');

  await page.getByTestId('sync-again').click();
  await expect(page.getByTestId('sync-status')).toHaveText(/Waiting to start|Syncing now/);
  await expect(page.getByTestId('sync-status')).toHaveText('Completed with open records');
  await expect(row).toHaveCount(0);
  await expect(problem(page, 'payroll ID 5833')).toHaveCount(0);
  await expect(page.getByTestId('sync-problem')).toHaveCount(2);
});

test('F01/B03: a refused match says why and stays open', async ({ page }) => {
  await open(page, DAVIS, { ...after('partial'), 'fv-mock-fail': 'payroll.matchWorker' });
  await page.getByRole('button', { name: /^Match Worker / }).click();
  const dialog = page.getByRole('dialog', { name: 'Match Worker' });
  await dialog.getByRole('button', { name: 'Yes, Same Person' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Something went wrong on our side. Try again in a moment.',
  );
});

test('F01/B03: a failed sync says why, and Try Again recovers', async ({ page }) => {
  await open(page, DAVIS, after('failed'));
  await expect(page.getByTestId('sync-status')).toHaveText('Failed');
  const failed = page.getByTestId('sync-failed');
  await expect(failed).toContainText('The provider is unavailable');
  await expect(page.getByTestId('sync-facts')).toContainText('Tried');
  await expect(failed.getByRole('link', { name: 'Open Integrations' })).toHaveAttribute(
    'href',
    /\/integrations\/0199c0f0-9c50-/,
  );
  await page.getByTestId('run-comparison-button').click();
  await expect(page.getByTestId('compare-error')).toHaveText(
    'The payroll provider can’t be reached right now. Try again in a few minutes. Nothing was compared.',
  );
  await shoot(page, 'failed');
  await page.getByRole('button', { name: 'Try Again' }).click();
  await expect(page.getByTestId('sync-status')).toHaveText('Completed');
  await expect(failed).toHaveCount(0);
});

test('F01/B03: a running sync is followed to its result, with no counts before it', async ({
  page,
}) => {
  await open(page, DAVIS, after('running'));
  await expect(page.getByTestId('sync-status')).toHaveText(/Waiting to start|Syncing now/);
  await expect(page.getByTestId('sync-facts')).toContainText('Records readNot known yet');
  await expect(page.getByTestId('sync-again')).toBeDisabled();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-running.png`, fullPage: true });
  await expect(page.getByTestId('sync-status')).toHaveText('Completed with open records');
  await expect(page.getByTestId('sync-again')).toBeEnabled();
});

test('F01/B03: a clean automatic sync, and one with nothing new', async ({ page }) => {
  await open(page, DAVIS, after('succeeded'));
  await expect(page.getByTestId('sync-status')).toHaveText('Completed');
  await expect(page.getByTestId('sync-facts')).toContainText('Automatically, on the schedule');
  await expect(page.getByTestId('sync-clean')).toHaveText(
    'Every record was placed. Nothing needs your attention.',
  );
  await shoot(page, 'succeeded');
  await page.evaluate(() => window.sessionStorage.setItem('fv-mock-payroll-sync', 'empty'));
  await page.reload();
  await expect(page.getByTestId('sync-clean')).toHaveText(
    'QuickBooks Payroll had nothing new for this client.',
  );
  await shoot(page, 'nothing-new');
});

test('F01/B03: never synced: the first sync links the company, and brings its runs', async ({
  page,
}) => {
  await open(page, DAVIS);
  const state = page.getByTestId('sync-state');
  await expect(state).toContainText('No company is linked to Davis Consulting yet');
  await shoot(page, 'not-linked');
  await state.getByRole('button', { name: 'Link Company and Sync' }).click();
  await expect(page.getByText('Sync started with QuickBooks Payroll.')).toBeVisible();
  await expect(page.getByTestId('sync-status')).toHaveText('Completed with open records');
  await page.getByRole('tab', { name: 'Payroll Runs', exact: true }).click();
  await expect(page.getByTestId('imported-run')).toHaveCount(2);
});

test('F01/B03: the company of another client is never synced, compared or shown here', async ({
  page,
}) => {
  await open(page, THOMPSON);
  await expect(page.getByTestId('sync-state')).toContainText(
    'The connected company belongs to another client',
  );
  await expect(page.getByTestId('tab-sync')).not.toContainText('Walker');
  await expect(page.getByTestId('provider-compare')).toHaveCount(0);
  await expect(page.getByTestId('sync-again')).toHaveCount(0);
  await shoot(page, 'linked-to-another');
  await page.getByTestId('sync-completed-payroll-header').click();
  await expect(
    page.getByText('The connected company belongs to another payroll client of your firm, so'),
  ).toBeVisible();
});

test('F01/B03: no connector, not connected, and a load that fails', async ({ page }) => {
  await open(page, GREEN);
  await expect(page.getByTestId('sync-tab-blocked')).toHaveText(
    "Firmivra can't sync Gusto yet (no connector).",
  );
  await expect(page.getByTestId('provider-compare')).toHaveCount(0);
  await shoot(page, 'no-connector');
  await page.goto(`${app}/payroll/clients/${JORDAN}?tab=sync`);
  await expect(page.getByTestId('sync-state')).toContainText('OnPay is not connected');
  await shoot(page, 'not-connected');

  await page.evaluate(() => window.sessionStorage.setItem('fv-mock-fail', 'payroll.syncResult'));
  await page.goto(`${app}/payroll/clients/${TURNER}?tab=sync`);
  const state = page.getByTestId('sync-state');
  await expect(state).toContainText('The last sync could not be loaded');
  await shoot(page, 'load-error');
  await page.evaluate(() => window.sessionStorage.removeItem('fv-mock-fail'));
  await state.getByRole('button', { name: 'Try Again' }).click();
  await expect(page.getByTestId('sync-status')).toHaveText('Completed');
});

test('F01/B03: the loading state', async ({ page }) => {
  await open(page, TURNER, { 'fv-mock-fail': 'payroll.syncResult@slow' });
  await expect(page.getByText('Loading the last sync…')).toBeVisible();
  await expect(page.getByTestId('sync-status')).toHaveText('Completed');
});

test('F01/B03: Staff match workers of their own client, and see nothing of another’s', async ({
  page,
}) => {
  await open(page, DAVIS, { ...after('partial'), 'fv-mock-role': 'STAFF' });
  await expect(page.getByRole('button', { name: /^Match Worker / })).toBeVisible();
  await page.goto(`${app}/payroll/clients/${TURNER}?tab=sync`);
  await expect(page.getByTestId('sync-state')).toContainText(
    "We couldn't find that. It may have been removed.",
  );
  await expect(page.getByTestId('sync-facts')).toHaveCount(0);
  // Integrations is an Owner's or Admin's: no link that Staff cannot follow.
  await page.evaluate(() => window.sessionStorage.setItem('fv-mock-payroll-sync', 'failed'));
  await page.goto(`${app}/payroll/clients/${DAVIS}?tab=sync`);
  await expect(page.getByTestId('sync-failed')).toContainText(
    'An Owner or Admin manages this in Integrations.',
  );
  await expect(
    page.getByTestId('tab-sync').getByRole('link', { name: 'Open Integrations' }),
  ).toHaveCount(0);
});

test('F01/B03: the Overview says what is open and leads to it; QuickBooks’ limits are said', async ({
  page,
}) => {
  await open(page, DAVIS, after('partial'), 'overview');
  await expect(page.getByTestId('sync-attention')).toHaveText('4 records need attention');
  await shoot(page, 'overview');
  await page.getByTestId('sync-attention').click();
  await expect(page.getByRole('tab', { name: 'Provider Sync' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const limits = page.getByTestId('provider-limits');
  for (const what of ['Contractors', 'Tax forms', 'Tax filings', 'Onboarding progress'])
    await expect(limits).toContainText(what);

  await page.getByRole('tab', { name: 'Employees', exact: true }).click();
  await expect(
    page.getByTestId('worker-source').filter({ hasText: 'Added in Firmivra' }),
  ).toHaveCount(1);
  await expect(
    page.getByTestId('worker-source').filter({ hasText: 'From the provider' }),
  ).toHaveCount(5);
  await page.getByRole('tab', { name: /^Contractors/ }).click();
  await expect(page.getByTestId('provider-limit')).toContainText('does not share contractors');
  await shoot(page, 'contractors');
  await page.getByRole('tab', { name: 'Tax Filings', exact: true }).click();
  await expect(page.getByTestId('provider-limit')).toContainText('does not share tax filings');
  await page.getByRole('tab', { name: 'Reports', exact: true }).click();
  await expect(page.getByTestId('year-end').getByTestId('provider-limit')).toContainText(
    'does not share W-2, W-3 or 1099 forms',
  );
  // Another provider's client is told nothing about QuickBooks.
  await page.goto(`${app}/payroll/clients/${TURNER}?tab=filings`);
  await expect(page.getByTestId('tab-filings')).toBeVisible();
  await expect(page.getByTestId('provider-limit')).toHaveCount(0);
});

test('F09: imported runs are marked, open with the provider’s figures, and approving completes one', async ({
  page,
}) => {
  await open(page, DAVIS, after('partial'), 'runs');
  const imported = page.getByRole('row').filter({ has: page.getByTestId('imported-run') });
  await expect(imported).toHaveCount(2);
  await expect(page.getByTestId('imported-note')).toBeVisible();
  for (const row of await imported.all())
    await expect(row.getByTestId('provider-state')).toHaveText('Provider-confirmed');
  await shoot(page, 'runs');

  // History: a completed import opens as it was approved.
  await imported.getByRole('link', { name: /^View / }).click();
  await expect(page.getByTestId('imported-banner')).toContainText('kept as they were approved');
  await expect(page.getByTestId('hours-source').first()).toHaveText('From QuickBooks Time');
  await expect(page.getByTestId('run-summary')).toContainText('Payroll Summary (Provider)');
  await expect(page.getByTestId('run-summary')).toContainText('Confirmed by the provider.');
  await shoot(page, 'run-history');
  await page.getByRole('link', { name: 'Compare with QuickBooks Payroll' }).click();
  await expect(page.getByTestId('provider-compare')).toBeVisible();

  await page.getByRole('tab', { name: 'Payroll Runs', exact: true }).click();
  await imported.getByRole('link', { name: /^Review / }).click();
  await expect(page.getByTestId('imported-banner')).toContainText('nothing is submitted');
  await shoot(page, 'run-to-approve');
  await page.getByRole('button', { name: 'Approve & Complete' }).click();
  await expect(
    page.getByText('Payroll approved and completed with the provider’s figures.'),
  ).toBeVisible();
  await expect(page.getByTestId('submit-provider')).toHaveCount(0);
  await expect(page.getByTestId('imported-banner')).toContainText('kept as they were approved');
});

test('F09: a reopened import no longer claims the provider’s figures; Staff cannot approve one', async ({
  page,
}) => {
  await open(page, DAVIS, after('partial'), 'runs');
  await page.getByRole('link', { name: /^Review / }).click();
  await page.getByRole('button', { name: 'Reopen', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('Checking the hours');
  await dialog.getByRole('button', { name: /^Reopen/ }).click();
  await expect(page.getByTestId('imported-banner')).toContainText(
    'may no longer be the provider’s',
  );
  await expect(page.getByTestId('provider-state')).toHaveText('Not provider-confirmed');
  await expect(page.getByTestId('run-summary')).toContainText('Payroll Summary (Preview)');

  await page.evaluate(() => window.sessionStorage.setItem('fv-mock-role', 'STAFF'));
  await page.goto(`${app}/payroll/clients/${DAVIS}?tab=runs`);
  await page.getByRole('link', { name: /^Review / }).click();
  await expect(page.getByTestId('approve-run')).toBeDisabled();
  await expect(page.getByText('Only an Admin or Owner can approve.')).toBeVisible();
});

test('F09: Compare with Provider shows totals, each run and what differs in words', async ({
  page,
}) => {
  // A fixed day: the mock's payrolls are dated in this month, so how many were paid by today
  // depends on the day.
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00-05:00'));
  await open(page, DAVIS, after('partial'));
  await page.getByTestId('run-comparison-button').click();
  const result = page.getByTestId('compare-result-panel');
  await expect(result.getByRole('status')).toContainText('3 of 7 payrolls do not match.');
  await expect(result).toContainText(/QuickBooks Payroll was checked at [A-Z][a-z]{2} \d/);
  await expect(page.getByTestId('compare-unreadable')).toContainText(
    '1 payroll in QuickBooks Payroll could not be read',
  );
  const runs = page.getByTestId('compare-runs');
  const labels = runs.getByTestId('compare-result');
  await expect(labels.filter({ hasText: 'Same on both' })).toHaveCount(4);
  const different = runs.getByRole('row').filter({ hasText: 'Different figures' });
  await expect(different).toContainText('$250.00 more in QuickBooks Payroll');
  await expect(different).toContainText('No figure from QuickBooks Payroll');
  await expect(labels.filter({ hasText: 'Only in QuickBooks Payroll' })).toHaveCount(1);
  await expect(labels.filter({ hasText: 'Only in Firmivra' })).toHaveCount(1);
  // A total with a missing figure is a dash, never a part of it.
  await expect(
    page.getByTestId('compare-totals').getByRole('row').filter({ hasText: 'Employer Benefits' }),
  ).toContainText('—');
  await shoot(page, 'compare-differences');
  await page.getByLabel('Show only differences').check();
  await expect(labels).toHaveCount(3);
});

test('F09: a comparison that matches, one with nothing in it, and dates it cannot take', async ({
  page,
}) => {
  await open(page, TURNER);
  const status = page.getByTestId('compare-result-panel').getByRole('status');
  await page.getByTestId('run-comparison-button').click();
  await expect(status).toContainText(
    /All \d+ payrolls are in Firmivra and ADP with the same figures\./,
  );
  await expect(page.getByLabel('Show only differences')).toHaveCount(0);
  await shoot(page, 'compare-match');

  await page.getByLabel('First pay date').fill('2020-01-01');
  await page.getByLabel('Last pay date').fill('2020-12-31');
  await page.getByTestId('run-comparison-button').click();
  await expect(status).toContainText('Neither Firmivra nor ADP has a completed payroll');
  await shoot(page, 'compare-nothing');

  await page.getByLabel('Last pay date').fill('2021-06-30');
  await page.getByTestId('run-comparison-button').click();
  await expect(page.getByText('Compare at most one year at a time.')).toBeVisible();
  await page.getByLabel('Last pay date').fill('2019-12-31');
  await page.getByTestId('run-comparison-button').click();
  await expect(page.getByText('The last pay date is before the first.')).toBeVisible();
  await shoot(page, 'compare-dates');
});
