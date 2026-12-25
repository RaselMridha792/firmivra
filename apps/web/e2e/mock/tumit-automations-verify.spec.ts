import { type Page, expect, test } from '@playwright/test';

// Automations Review 3, the verify rows (Tumit, firmivra-team #81) in mock mode
// (playwright.mock.config.ts, as an Owner; the mock answers as the API): R11 missed-run recovery,
// R12 conflicting rules, R32 rule and action behaviour, R33 permissions and history, R34 manual
// confirmation and import. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/automations`;

const openSettings = async (page: Page) => {
  await page.goto(`${base}/logs`);
  await page.getByRole('button', { name: 'View Automation Settings' }).click({ timeout: 60_000 });
  await expect(page.getByTestId('settings-form')).toBeVisible();
};
const saveSettings = async (page: Page) => {
  await page.getByRole('button', { name: 'Save Settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await page.getByRole('button', { name: 'View Automation Settings' }).click();
  await expect(page.getByTestId('settings-form')).toBeVisible();
};
/** The Skipped tab over all time, then the details of the first run with this reason. */
const openSkipped = async (page: Page, reason: RegExp) => {
  await page.goto(`${base}/logs`);
  await page
    .getByRole('tablist', { name: 'Activity' })
    .getByRole('tab', { name: 'Skipped' })
    .click({ timeout: 60_000 });
  await page.getByRole('combobox', { name: 'Date range' }).selectOption({ label: 'All Time' });
  const table = page.getByTestId('logs-table');
  const views = table.getByRole('button', { name: /^View / });
  await expect(views.first()).toBeVisible();
  const details = page.getByTestId('log-details');
  const count = await views.count();
  for (let i = 0; i < count; i += 1) {
    await views.nth(i).click();
    await expect(details.getByTestId('run-skip-reason')).toBeVisible();
    if (reason.test((await details.getByTestId('run-skip-reason').textContent()) ?? ''))
      return details;
  }
  throw new Error(`No skipped run says ${String(reason)}`);
};

test('R11: the firm default takes Run once, Skip or a bounded replay, says what each does, and keeps it', async ({
  page,
}) => {
  await openSettings(page);
  const policy = page.getByLabel('Default missed-run policy');
  const hint = page.getByTestId('missed-policy-hint');
  const save = page.getByRole('button', { name: 'Save Settings' });
  await expect(policy.getByRole('option')).toHaveText([
    'Run once on recovery',
    'Skip missed runs',
    'Replay within a window',
  ]);
  await expect(policy).toHaveValue('RUN_ONCE');
  await expect(hint).toContainText('still runs once when they are back');
  // The window belongs to the bounded replay only.
  await expect(page.getByLabel('Replay window (days)')).toHaveCount(0);

  await policy.selectOption('SKIP');
  await expect(hint).toContainText('logged as Skipped');
  await expect(page.getByLabel('Replay window (days)')).toHaveCount(0);
  await saveSettings(page);
  await expect(policy).toHaveValue('SKIP');

  await policy.selectOption('REPLAY_WINDOW');
  await expect(hint).toContainText('within this many days');
  const days = page.getByLabel('Replay window (days)');
  for (const bad of ['0', '91', '1.5', '']) {
    await days.fill(bad);
    await expect(page.getByText('Enter a whole number of days from 1 to 90.')).toBeVisible();
    await expect(save).toBeDisabled();
  }
  await days.fill('3');
  await expect(page.getByText('Enter a whole number of days from 1 to 90.')).toHaveCount(0);
  await saveSettings(page);
  await expect(policy).toHaveValue('REPLAY_WINDOW');
  await expect(page.getByLabel('Replay window (days)')).toHaveValue('3');
});

test('R11: a rule follows the firm or takes its own missed-run choice, and keeps it after saving', async ({
  page,
}) => {
  // The mock keeps its data for the page's life: move inside the app, never reload.
  const openRule = async () => {
    await page.getByRole('searchbox', { name: 'Search rules' }).fill('document upload');
    await page
      .getByTestId('rules-table')
      .getByTestId('rule-link')
      .first()
      .click({ timeout: 60_000 });
    await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}\/edit$/);
  };
  const reopen = async () => {
    await page.goBack();
    await expect(page).toHaveURL(/\/automations$/);
    await openRule();
  };
  await page.goto(base);
  await openRule();
  const settings = page.getByTestId('step-settings');
  const policy = settings.getByLabel('Missed-run policy');
  const hint = settings.getByTestId('rule-missed-policy-hint');
  await expect(policy.getByRole('option')).toHaveText([
    'Use firm default',
    'Run once on recovery',
    'Skip missed runs',
    'Replay within a window',
  ]);
  await expect(policy).toHaveValue('FIRM_DEFAULT');
  await expect(hint).toContainText('follows the firm’s choice');

  await policy.selectOption('REPLAY_WINDOW');
  await expect(hint).toContainText('within this many days');
  const days = settings.getByLabel('Replay window (days)');
  // Outside 1 to 90 the rule is not saved, and the field says why.
  await days.fill('120');
  await page.getByTestId('save-draft').click();
  await expect(settings.getByText('Enter a whole number of days from 1 to 90.')).toBeVisible();
  await days.fill('2');
  await page.getByTestId('save-draft').click();
  await expect(page.getByText('Rule saved as a draft.')).toBeVisible();
  await expect(settings.getByText('Enter a whole number of days from 1 to 90.')).toHaveCount(0);

  await reopen();
  await expect(policy).toHaveValue('REPLAY_WINDOW');
  await expect(settings.getByLabel('Replay window (days)')).toHaveValue('2');
  // Back to the firm's choice.
  await policy.selectOption('FIRM_DEFAULT');
  await expect(settings.getByLabel('Replay window (days)')).toHaveCount(0);
  await page.getByTestId('save-draft').click();
  await expect(page.getByText('Rule saved as a draft.')).toBeVisible();
  await reopen();
  await expect(policy).toHaveValue('FIRM_DEFAULT');
});

test('R11: a missed run that was skipped is in the logs as Skipped, with its reason and no error', async ({
  page,
}) => {
  const details = await openSkipped(page, /Missed runs is set to Skip/);
  await expect(details.getByText('Skipped', { exact: true }).first()).toBeVisible();
  await expect(details.getByTestId('run-skip-reason')).toContainText(
    /^Skipped: This came due on .+ while automations were not running, and Missed runs is set to Skip\.$/,
  );
  // A skip did not fail: no error, nothing to re-run, and no action ran.
  await expect(details.getByTestId('run-error')).toHaveCount(0);
  await expect(details.getByTestId('rerun')).toHaveCount(0);
  await expect(details.getByTestId('action-log')).toContainText('No action ran for this record.');

  // The bounded replay says which window the run fell outside.
  const older = await openSkipped(page, /replay window/);
  await expect(older.getByTestId('run-skip-reason')).toContainText(
    /more than 7 days before automations ran again, outside the Missed runs replay window\.$/,
  );
});

test('R12: the firm chooses how conflicting rules are settled, sees what each choice does, and it is kept', async ({
  page,
}) => {
  await openSettings(page);
  const policy = page.getByLabel('Rule conflict policy');
  const hint = page.getByTestId('conflict-policy-hint');
  await expect(policy.getByRole('option')).toHaveText([
    'Priority, then oldest rule',
    'Skip both and log the conflict',
  ]);
  await expect(policy).toHaveValue('PRIORITY_THEN_OLDEST');
  await expect(hint).toContainText(
    'the higher priority rule acts (the older one at the same priority)',
  );
  await policy.selectOption('SKIP_BOTH');
  await expect(hint).toContainText('neither acts');
  await saveSettings(page);
  await expect(policy).toHaveValue('SKIP_BOTH');
  await expect(hint).toContainText('neither acts');
  await policy.selectOption('PRIORITY_THEN_OLDEST');
  await saveSettings(page);
  await expect(policy).toHaveValue('PRIORITY_THEN_OLDEST');
});

test('R12: the rule that gave way is in the logs as Skipped, naming the other rule and the field', async ({
  page,
}) => {
  const details = await openSkipped(page, /also changes this client/);
  await expect(details.getByTestId('run-skip-reason')).toContainText(
    /^Skipped: The rule “.+” also changes this client’s status for this event and goes first \(higher priority, or older at the same priority\)\.$/,
  );
  await expect(details.getByTestId('run-error')).toHaveCount(0);
  await expect(details.getByTestId('rerun')).toHaveCount(0);
  await expect(details.getByTestId('action-log')).toContainText('No action ran for this record.');
  // The rule's own priority, which decides who goes first, is set in the builder.
  await page.goto(`${base}/new`);
  const priority = page.getByTestId('step-settings').getByLabel('Priority', { exact: true });
  await expect(priority).toBeVisible({ timeout: 60_000 });
  await expect(priority.getByRole('option')).toHaveCount(3);
});
