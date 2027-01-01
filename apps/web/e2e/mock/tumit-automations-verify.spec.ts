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
    // By name, so a click before the search lands never opens another rule.
    await page
      .getByTestId('rules-table')
      .getByTestId('rule-link')
      .filter({ hasText: 'Document Upload Notification' })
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

test('R32: timing needs how long, actions keep their order and can wait for an earlier one, and the end date and duplicate window are set in Settings', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  await page
    .getByLabel('Trigger Event *')
    .selectOption({ label: 'Deadline Approaching' }, { timeout: 60_000 });
  // Before or after: the rule says when, in the firm's own time zone.
  await page.getByLabel('When *').selectOption('BEFORE');
  await page.getByLabel('Before *').fill('14');
  await expect(page.getByTestId('trigger-timezone')).toContainText('America/New_York');

  // Two actions in order; only a later action can wait for an earlier one.
  await page.getByRole('button', { name: 'Add Action' }).click();
  await page.getByLabel('Action 1', { exact: true }).selectOption('CREATE_TASK');
  await page.getByRole('button', { name: 'Add Action' }).click();
  await page.getByLabel('Action 2', { exact: true }).selectOption('SEND_EMAIL');
  await expect(page.getByLabel('Action 1 runs after')).toHaveCount(0);
  const after = page.getByLabel('Action 2 runs after');
  await expect(after.getByRole('option')).toHaveText(['Runs on its own', 'After action 1']);
  await after.selectOption({ label: 'After action 1' });
  await expect(page.getByRole('button', { name: 'Move action 1 up' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Move action 2 down' })).toBeDisabled();
  // Moved up, the email is first and the task second.
  await page.getByRole('button', { name: 'Move action 2 up' }).click();
  await expect(page.getByLabel('Action 1', { exact: true })).toHaveValue('SEND_EMAIL');
  await expect(page.getByLabel('Action 2', { exact: true })).toHaveValue('CREATE_TASK');
  await expect(page.getByLabel('Action 1 runs after')).toHaveCount(0);

  await page.getByLabel('Action 1: Email Template *').selectOption({ index: 1 });
  await expect(page.getByTestId('trigger-hint')).toContainText('14 days before due date');
  await page.getByLabel('When *').selectOption('AFTER');
  await page.getByLabel('After *').fill('2');
  await expect(page.getByTestId('trigger-hint')).toContainText('2 days after due date');

  // The duplicate window and the end date.
  const settings = page.getByTestId('step-settings');
  const window = settings.getByLabel('Duplicate window in days');
  await expect(settings.getByLabel('Prevent duplicate actions (within')).toBeChecked();
  await window.fill('30');
  const ends = settings.locator('input[type="date"][aria-label="Expiration date"]');
  await expect(ends).toBeDisabled();
  await settings.getByLabel('Set expiration date (optional)').check();
  await expect(ends).toBeEnabled();
  await ends.fill('2030-12-31');
  await page.getByLabel('Rule Name *').fill('R32 ordered rule');
  await page.getByTestId('save-draft').click();
  // Saved, the builder moves to the rule's own page and shows what was kept.
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}\/edit$/);
  await expect(page.getByLabel('Action 1', { exact: true })).toHaveValue('SEND_EMAIL');
  await expect(window).toHaveValue('30');
  await expect(ends).toHaveValue('2030-12-31');
});

test('R32: a run lists its actions in the order they ran, each with its own result, and a skipped duplicate says so', async ({
  page,
}) => {
  await page.goto(`${base}/logs`);
  await page
    .getByRole('tablist', { name: 'Activity' })
    .getByRole('tab', { name: 'Failed' })
    .click({ timeout: 60_000 });
  await page.getByRole('combobox', { name: 'Date range' }).selectOption({ label: 'All Time' });
  await page
    .getByRole('row')
    .filter({ hasText: 'Partial' })
    .first()
    .getByRole('button', { name: /^View / })
    .click();
  const details = page.getByTestId('log-details');
  const rows = details.getByTestId('action-log').getByRole('row');
  await expect(rows.first()).toContainText('Success');
  await expect(rows.last()).toContainText('Failed');
  await expect(rows.last().getByTestId('action-retry')).toContainText('Safe to retry');
  // The rule as it was when this ran, in order.
  await details.getByRole('tab', { name: 'Rule Configuration' }).click();
  await expect(details.getByTestId('run-config').getByRole('listitem')).not.toHaveCount(0);

  const skipped = await openSkipped(page, /already had a run of this rule/);
  await expect(skipped.getByTestId('run-skip-reason')).toContainText(
    'in the last 7 days (Prevent duplicates, in the rule',
  );
  await expect(skipped.getByTestId('run-error')).toHaveCount(0);
});

/** A member whose Automations right is View only, as the API resolves a view-only role. */
const viewOnly = async (page: Page) =>
  page.addInitScript(() => {
    window.sessionStorage.setItem('fv-mock-role', 'STAFF');
    window.sessionStorage.setItem('fv-mock-grants', JSON.stringify({ AUTOMATIONS: ['VIEW'] }));
  });

test('R33: a view-only member reads the rules and opens one, with nothing to create, turn on, change or archive', async ({
  page,
}) => {
  await viewOnly(page);
  await page.goto(base);
  await expect(page.getByTestId('rules-table').getByTestId('rule-link').first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByTestId('create-rule')).toHaveCount(0);
  // Confirming an outcome needs a write right too, so a reader is not offered it.
  await expect(page.getByTestId('quick')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm an External Event' })).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search rules' }).fill('document upload');
  await expect(page.getByTestId('rules-table').getByTestId('rule-link')).toHaveCount(1);
  // The on or off switch is locked, and the menu only reads.
  await expect(page.getByRole('switch')).toBeDisabled();
  await page.getByRole('button', { name: 'Actions for Document Upload Notification' }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['View / Edit', 'View Logs']);
  await page.getByRole('menuitem', { name: 'View / Edit' }).click();
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}\/edit$/);
  // The rule opens to read: its name and steps are there, the saving buttons are not.
  await expect(page.getByLabel('Rule Name *')).toHaveValue('Document Upload Notification');
  await expect(page.getByTestId('builder-read-only')).toContainText('You can read this rule.');
  // Every field is locked, and what needs the write right says so instead of failing.
  const fields = page.getByTestId('builder-fields');
  await expect(page.getByLabel('Rule Name *')).toBeDisabled();
  await expect(fields.getByRole('button', { name: 'Add Condition' })).toBeDisabled();
  await expect(fields.getByRole('button', { name: 'Add Action' })).toBeDisabled();
  await expect(page.getByTestId('condition-matches')).toHaveCount(0);
  await expect(page.getByTestId('step-review')).toContainText(
    'needs a create or edit right on Automations',
  );
  await expect(page.getByTestId('affects')).toContainText('needs a create or edit right');
  for (const id of ['save-draft', 'save-activate', 'test-only'])
    await expect(page.getByTestId(id)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save as Template' })).toHaveCount(0);
});

test('R33: a view-only member reads the logs, the settings and the templates, with no retry, export, save, import or use', async ({
  page,
}) => {
  await viewOnly(page);
  await page.goto(`${base}/logs`);
  await page
    .getByRole('tablist', { name: 'Activity' })
    .getByRole('tab', { name: 'Failed' })
    .click({ timeout: 60_000 });
  await page.getByRole('combobox', { name: 'Date range' }).selectOption({ label: 'All Time' });
  await page
    .getByTestId('logs-table')
    .getByRole('button', { name: /^View / })
    .first()
    .click();
  const details = page.getByTestId('log-details');
  // The failed run and its reason are readable; the retry is not offered.
  await expect(details.getByTestId('run-error')).toBeVisible();
  await expect(details.getByTestId('rerun')).toHaveCount(0);
  await expect(page.getByTestId('export-logs')).toHaveCount(0);
  await expect(page.getByTestId('export-logs-pdf')).toHaveCount(0);

  await page.getByRole('button', { name: 'View Automation Settings' }).click();
  await expect(page.getByTestId('settings-read-only')).toContainText(
    'Changing them needs the Manage right on Automations.',
  );
  await expect(page.getByLabel('Do not contact clients during quiet hours')).toBeDisabled();
  await expect(page.getByLabel('Longest chain')).toBeDisabled();
  await expect(page.getByLabel('Default missed-run policy')).toBeDisabled();
  await expect(page.getByLabel('Rule conflict policy')).toBeDisabled();
  await expect(page.getByLabel('Manual Event Confirmation')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save Settings' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel' }).click();

  await page.goto(`${base}/templates`);
  const table = page.getByTestId('template-table');
  await expect(table.getByText('Payroll Tax Filing Workflow').first()).toBeVisible({
    timeout: 60_000,
  });
  // Exporting a template needs the same write right in the API.
  await expect(table.getByRole('button', { name: /^Export / })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Import Template' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Install starter templates' })).toHaveCount(0);
  await expect(table.getByRole('button', { name: /^Use template / })).toHaveCount(0);
  await expect(table.getByRole('button', { name: /^(Archive|Restore) / })).toHaveCount(0);
});

test('R33: a member who may create, without managing Automations, can confirm an event', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.sessionStorage.setItem('fv-mock-role', 'STAFF');
    window.sessionStorage.setItem(
      'fv-mock-grants',
      JSON.stringify({ AUTOMATIONS: ['VIEW', 'CREATE'] }),
    );
  });
  await page.goto(base);
  await expect(page.getByRole('button', { name: 'Confirm an External Event' })).toBeVisible({
    timeout: 60_000,
  });
});

test('R33: an Owner still has every action the view-only member lacks', async ({ page }) => {
  await page.goto(base);
  await expect(page.getByTestId('create-rule')).toBeVisible({ timeout: 60_000 });
  await page.goto(`${base}/templates`);
  await expect(page.getByRole('button', { name: 'Import Template' })).toBeVisible({
    timeout: 60_000,
  });
  const table = page.getByTestId('template-table');
  await expect(table.getByRole('button', { name: /^Use template / }).first()).toBeVisible();
  await expect(table.getByRole('button', { name: /^Archive / }).first()).toBeVisible();
  await page.goto(`${base}/new`);
  await expect(page.getByTestId('save-draft')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('builder-read-only')).toHaveCount(0);
});

test('R34: an outcome is confirmed for one record and one occurrence; the same one again is refused, and off means off', async ({
  page,
}) => {
  await page.goto(base);
  // Off (the default): the dialog says so and can't confirm.
  await page.getByRole('button', { name: 'Confirm an External Event' }).click({ timeout: 60_000 });
  let dialog = page.getByTestId('confirm-event');
  await expect(dialog.getByRole('alert')).toContainText('Manual Event Confirmation is off.');
  await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  // An Owner turns it on in Automation Settings (reached inside the app: the mock keeps it).
  await page.getByRole('link', { name: 'Automation Logs' }).first().click();
  await page.getByRole('button', { name: 'View Automation Settings' }).click();
  await page.getByLabel('Manual Event Confirmation').check();
  await page.getByRole('button', { name: 'Save Settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Automation', exact: true })
    .click();

  const confirmOnce = async (occurrence: string) => {
    await page.getByRole('button', { name: 'Confirm an External Event' }).click();
    dialog = page.getByTestId('confirm-event');
    await expect(dialog).toContainText('once per occurrence');
    await expect(dialog).toContainText('never files, submits, charges or changes the record');
    await dialog.getByLabel('Outcome *').selectOption({ label: 'Custom event confirmed' });
    const client = dialog.getByRole('combobox', { name: 'Client' });
    await client.fill('Northwind');
    await dialog.getByRole('option', { name: 'Northwind Bakery LLC (fake)' }).click();
    await dialog.getByLabel('Occurrence *').fill(occurrence);
    await dialog.getByLabel('Event name *').fill('Signed in person');
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  };
  // One record at a time: a single client, a single record list (never a multi-select).
  await page.getByRole('button', { name: 'Confirm an External Event' }).click();
  dialog = page.getByTestId('confirm-event');
  await expect(dialog.getByLabel('Outcome *')).toBeVisible();
  await expect(dialog.locator('select[multiple]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  await confirmOnce('2026-12-01');
  await expect(page.getByText('Outcome confirmed.')).toBeVisible();
  // The same occurrence again: refused, and it says a confirmation can't be changed.
  await confirmOnce('2026-12-01');
  // (The Documents mock does not know this client, so its evidence list says so in its own alert.)
  await expect(
    dialog.getByRole('alert').filter({
      hasText: 'This occurrence is confirmed already; a confirmation can’t be changed.',
    }),
  ).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  // Another occurrence is its own confirmation.
  await confirmOnce('2026-12-02');
  await expect(page.getByText('Outcome confirmed.')).toBeVisible();
});

test('R34: importing pasted text adds a template only; a record id is refused, another firm’s choices are left out, and a missing connection is flagged and explained', async ({
  page,
}) => {
  await page.goto(`${base}/templates`);
  await page
    .getByRole('button', { name: 'Export Payroll Tax Filing Workflow' })
    .click({ timeout: 60_000 });
  const exported = JSON.parse(await page.getByTestId('exported').locator('pre').innerText());
  expect(exported).toMatchObject({ format: 'firmivra.automation-template', schemaVersion: 1 });
  const paste = async (body: object | string) => {
    if ((await page.getByTestId('import-form').count()) === 0)
      await page.getByRole('button', { name: 'Import Template' }).click();
    await page
      .getByTestId('import-form')
      .getByLabel('Template file')
      .fill(typeof body === 'string' ? body : JSON.stringify(body, null, 2));
    await page.getByRole('button', { name: 'Import', exact: true }).click();
  };
  const problem = page.getByTestId('import-form').getByTestId('import-error');
  const named = (name: string, over: (t: typeof exported) => void = () => undefined) => {
    const copy = structuredClone(exported);
    copy.template.name = name;
    over(copy);
    return copy;
  };

  // Pasted text that is not a template, a rule's own JSON, and an older version: each says why.
  await paste('{"name": "A rule", ');
  await expect(problem).toHaveText(
    'This is not a template file: it is not the text Firmivra exports.',
  );
  await paste({ name: 'A rule', category: 'CLIENTS', definition: exported.template.definition });
  await expect(problem).toContainText('This is not a Firmivra automation template.');
  await paste(
    named('Older', (t) => {
      t.schemaVersion = 0;
    }),
  );
  await expect(problem).toContainText('another version of Firmivra (version 0)');
  // A part the file must not carry (it would turn a rule on) is refused.
  await paste({ ...named('Sneaky'), activate: true });
  await expect(problem).toContainText('This template cannot be used here');
  // A record id typed into an action's text: a template names no record.
  await paste(
    named('Names a record', (t) => {
      t.template.definition.actions = [
        {
          id: 'note',
          type: 'ADD_CLIENT_NOTE',
          config: { body: 'For 01a14c08-b3bc-71b9-8871-3093128ae2be' },
        },
      ];
    }),
  );
  await expect(problem).toContainText('A template names no record');

  // The pasted export itself imports, as a template; the rules list is untouched.
  await paste(named('Pasted template'));
  await expect(page.getByText('Pasted template imported.')).toBeVisible();
  const table = page.getByTestId('template-table');
  await expect(table).toContainText('Pasted template');

  // A connection this firm lacks: imported, flagged in the list, and the preview says what to
  // connect before the template can be used.
  await paste(
    named('Needs QuickBooks', (t) => {
      t.template.requiredIntegrations = ['quickbooks'];
    }),
  );
  await expect(page.getByText('Needs QuickBooks imported.')).toBeVisible();
  const row = table.getByRole('row').filter({ hasText: 'Needs QuickBooks' });
  await expect(row.getByTestId('template-needs-connection')).toHaveText(
    'Needs a connection first: QuickBooks Online',
  );
  await row.getByRole('button', { name: 'Use template Needs QuickBooks' }).click();
  const preview = page.getByRole('dialog');
  await expect(preview.getByRole('alert')).toContainText(
    'Connect QuickBooks Online in Integrations first.',
  );
  await expect(page.getByTestId('template-preview-use')).toBeDisabled();
});
