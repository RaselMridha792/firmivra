import { type Page, expect, test } from '@playwright/test';

// Automations Review 3 (Tumit, firmivra-team #81) in mock mode (playwright.mock.config.ts, as an
// Owner; the mock answers as the API): R06 a Partial run's details, R24 importing a template from
// a file, R25 log exports as CSV and PDF, R26 the log retention range, R27 the review before
// activation, R29 the trigger picker, R30 run history, R31 the template preview. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/automations`;

test('R06: a Partial run opens, with what each action did and whether retrying is safe', async ({
  page,
}) => {
  await page.goto(`${base}/logs`);
  // The Failed tab over all time lists failed and Partial runs, so a Partial run is on its first
  // page however the seeded runs fall.
  await page
    .getByRole('tablist', { name: 'Activity' })
    .getByRole('tab', { name: 'Failed' })
    .click({ timeout: 60_000 });
  await page.getByRole('combobox', { name: 'Date range' }).selectOption({ label: 'All Time' });
  const row = page.getByRole('row').filter({ hasText: 'Partial' }).first();
  await row.getByRole('button', { name: /^View / }).click();
  const details = page.getByTestId('log-details');
  await expect(details.getByText('Partial', { exact: true }).first()).toBeVisible();
  await expect(details.getByTestId('run-action-counts')).toContainText(/succeeded, 1 failed\.$/);
  await expect(
    details.getByTestId('action-retry').filter({ hasText: 'Safe to retry' }),
  ).toHaveCount(1);
  await expect(
    details.getByTestId('action-retry').filter({ hasText: 'Done: Re-run never repeats it.' }),
  ).not.toHaveCount(0);
  await expect(details.getByTestId('rerun')).toBeVisible();
});

test('R24: a template file is read and checked like pasted text, and never turns a rule on', async ({
  page,
}) => {
  await page.goto(`${base}/templates`);
  await page.getByRole('button', { name: 'Export Payroll Tax Filing Workflow' }).click();
  const exported = JSON.parse(await page.getByTestId('exported').locator('pre').innerText());
  await expect(page.getByTestId('download-exported')).toBeVisible();
  await page.getByRole('button', { name: 'Import Template' }).click();
  const dialog = page.getByTestId('import-form');
  await expect(dialog).toContainText('It never turns a rule on');
  const upload = async (name: string, body: string) =>
    dialog.getByTestId('import-file').setInputFiles({
      name,
      mimeType: 'application/json',
      buffer: Buffer.from(body),
    });
  const importButton = page.getByRole('button', { name: 'Import', exact: true });
  const problem = dialog.getByTestId('import-error');
  // Not JSON, another file's JSON, and another version: each says why.
  await upload('notes.json', 'not a template');
  await importButton.click();
  await expect(problem).toHaveText(
    'This is not a template file: it is not the text Firmivra exports.',
  );
  await upload('other.json', JSON.stringify({ hello: 'world' }));
  await importButton.click();
  await expect(problem).toContainText('This is not a Firmivra automation template.');
  await upload('newer.json', JSON.stringify({ ...exported, schemaVersion: 2 }));
  await importButton.click();
  await expect(problem).toContainText('another version of Firmivra (version 2)');
  // The exported file itself imports, as a template only.
  exported.template.name = 'Imported from a file';
  await upload('firmivra-automation-template.json', JSON.stringify(exported));
  await expect(dialog.getByTestId('import-file-name')).toHaveText(
    'Read from firmivra-automation-template.json.',
  );
  await expect(dialog.getByLabel('Template file')).toHaveValue(/Imported from a file/);
  await importButton.click();
  await expect(page.getByText('Imported from a file imported.')).toBeVisible();
  await expect(page.getByTestId('template-table')).toContainText('Imported from a file');
});

test('R25: the logs download as CSV and as PDF, for the runs as filtered', async ({ page }) => {
  await page.goto(`${base}/logs`);
  await page
    .getByRole('tab', { name: /Failed/ })
    .first()
    .click();
  const csv = page.waitForEvent('download');
  await page.getByTestId('export-logs').click();
  const file = await csv;
  expect(file.suggestedFilename()).toBe('automation-logs.csv');
  const text = (await file.createReadStream())
    .toArray()
    .then((parts) => Buffer.concat(parts as Buffer[]).toString('utf8'));
  const lines = (await text).split('\r\n');
  expect(lines[0]).toBe('"Rule","Status","Client","Run ID"');
  expect(lines.slice(1).every((l) => /"(Failed|Partial)"/.test(l))).toBe(true);
  await expect(page.getByText(/automation-logs\.csv: \d+ runs? exported\./)).toBeVisible();
  const pdf = page.waitForEvent('download');
  await page.getByTestId('export-logs-pdf').click();
  expect((await pdf).suggestedFilename()).toBe('automation-logs.pdf');
  await expect(page.getByText(/automation-logs\.pdf: \d+ runs? exported\./)).toBeVisible();
});

test('R33: a view-only Automations grant keeps logs readable and hides both exports', async ({
  page,
}) => {
  await page.addInitScript(() =>
    window.sessionStorage.setItem('fv-mock-grants', JSON.stringify({ AUTOMATIONS: ['VIEW'] })),
  );
  await page.goto(`${base}/logs`);
  await expect(page.getByTestId('logs-page')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Automation Logs & Rule Activity' }),
  ).toBeVisible();
  await expect(page.getByTestId('export-logs')).toHaveCount(0);
  await expect(page.getByTestId('export-logs-pdf')).toHaveCount(0);
});

test('R26: log retention takes 90 to 3,650 days, as the database does', async ({ page }) => {
  await page.goto(`${base}/logs`);
  await page.getByRole('button', { name: 'View Automation Settings' }).click();
  const days = page.getByLabel('Keep logs (days)');
  const save = page.getByRole('button', { name: 'Save Settings' });
  await expect(page.getByText('Between 90 and 3,650 days.')).toBeVisible();
  for (const bad of ['29', '89', '3651', '']) {
    await days.fill(bad);
    await expect(save).toBeDisabled();
    await expect(page.getByText('Enter a whole number of days from 90 to 3,650.')).toBeVisible();
  }
  await days.fill('90');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
});

/** The rules list redraws while it settles: open the row menu and pick the item until it lands. */
/** The page at both widths, for the pull request; never wider than the screen. */
const shot = async (page: Page, name: string) => {
  for (const [width, height, label] of [
    [1440, 1000, 'desktop'],
    [390, 844, '390'],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `e2e/screenshots/${name}-${label}.png` });
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
};

const pickFromMenu = async (page: Page, rule: string, item: string) =>
  expect(async () => {
    await page.getByRole('button', { name: `Actions for ${rule}` }).click();
    await page.getByRole('menuitem', { name: item }).click({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });

test('R27: one review before activation, from the builder and the list; Test Only saves nothing', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Trigger Event *').selectOption({ label: 'Deadline Approaching' });
  await page.getByRole('button', { name: 'Add Action' }).click();
  await page.getByLabel('Action 1', { exact: true }).selectOption('SEND_EMAIL');
  await page.getByLabel('Action 1: Email Template *').selectOption({ index: 1 });
  await page.getByLabel('Rule Name *').fill('Reviewed Reminder');
  await expect(page.getByTestId('preview-panel').first()).toContainText('All checks passed');
  // Test Only: the same review as a dry run; nothing is saved.
  await page.getByTestId('test-only').click();
  const review = page.getByTestId('activate-review');
  await expect(review).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('nothing is saved, sent or changed');
  await expect(page.getByTestId('review-activate')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page).toHaveURL(/\/automations\/new$/);
  // Save & Activate: trigger and timing, eligible records, actions, then Activate.
  await page.getByTestId('save-activate').click();
  await expect(review).toContainText('Trigger and timing');
  await expect(page.getByTestId('review-eligible')).toContainText(/\d+ records? match/);
  await expect(page.getByTestId('review-actions').getByRole('listitem')).toHaveCount(1);
  await page.getByTestId('review-activate').click();
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}\/edit$/);
  await expect(page.getByTestId('rule-summary')).toContainText('Active');

  // From the list: the menu's Activate opens the review; a rule that isn't ready stays off.
  await page.goto(base);
  await page.getByRole('searchbox', { name: 'Search rules' }).fill('new lead');
  await pickFromMenu(page, 'New Lead Follow-Up (draft)', 'Activate');
  await expect(page.getByTestId('activate-review')).toBeVisible();
  await expect(page.getByTestId('review-activate')).toBeDisabled();
  await expect(
    page.getByText('This rule is not ready to turn on. Fix the checks first.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search rules' }).fill('invoice overdue');
  // A paused rule is resumed, and the dialog says the pause's events are not acted on.
  await pickFromMenu(page, 'Invoice Overdue Notice', 'Resume');
  await expect(page.getByRole('dialog', { name: 'Review before resuming' })).toBeVisible();
  await expect(page.getByTestId('resume-note')).toContainText(
    'acts only on what happens after you resume it',
  );
  await expect(page.getByTestId('review-eligible')).toBeVisible();
  await expect(page.getByTestId('review-activate')).toHaveText('Resume');
  await shot(page, 'resume-note');
  await page.getByTestId('review-activate').click();
  await expect(page.getByText('Invoice Overdue Notice is active.')).toBeVisible();
});

test('R29: the trigger picker searches every module, grouped, with an example and a connection flag', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  const find = page.getByLabel('Find a trigger');
  const results = page.getByTestId('trigger-results');
  await find.fill('deadline');
  await expect(results.getByRole('heading', { level: 3 }).first()).toBeVisible();
  await expect(results).toContainText('Deadline Approaching');
  await expect(results).toContainText('estimated tax payment is due April 15');
  await find.fill('sync');
  await expect(results.getByRole('region', { name: 'Integrations' })).toContainText(
    'Integration Sync Failed',
  );
  await expect(results).toContainText('Needs a connection');
  await results.getByRole('button', { name: /Integration Sync Failed/ }).click();
  await expect(page.getByLabel('Trigger Event *')).toHaveValue('integration.sync_failed');
  await expect(page.getByTestId('trigger-needs-connection')).toContainText(
    'Connect it in Integrations',
  );
  await expect(results).toHaveCount(0);
  await find.fill('connection established');
  await results.getByRole('button', { name: /Connection established/ }).click();
  await expect(page.getByLabel('Trigger Event *')).toHaveValue('integration.connected');
  await expect(page.getByTestId('trigger-needs-connection')).toHaveCount(0);
  await find.fill('no such trigger here');
  await expect(results).toContainText('No trigger matches');
});

test('R29: only a connected accounting provider satisfies integration trigger requirements', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('firmivra-mock:automation-connected-providers'))
      sessionStorage.setItem('firmivra-mock:automation-connected-providers', 'mail-only');
  });
  await page.goto(`${base}/new`);
  const find = page.getByLabel('Find a trigger');
  const syncFailed = page.getByTestId('trigger-results').getByRole('button', {
    name: /Integration Sync Failed/,
  });
  await find.fill('sync');
  await syncFailed.click();
  await expect(page.getByTestId('trigger-needs-connection')).toContainText(
    'Connect it in Integrations',
  );

  await page.evaluate(() =>
    sessionStorage.setItem('firmivra-mock:automation-connected-providers', 'accounting'),
  );
  await page.reload();
  await page.getByLabel('Find a trigger').fill('sync');
  await page
    .getByTestId('trigger-results')
    .getByRole('button', { name: /Integration Sync Failed/ })
    .click();
  await expect(page.getByTestId('trigger-needs-connection')).toHaveCount(0);
});

test('R28: the explanation dialog finds clients beyond its initial list', async ({ page }) => {
  await page.goto(base);
  await expect(page.getByTestId('rule-link').first()).toBeVisible();
  await page.getByTestId('explain-rule').first().click();
  const dialog = page.getByTestId('explain-dialog');
  const client = dialog.getByRole('combobox', { name: 'Client' });
  await client.fill('Northwind');
  await expect(dialog.getByRole('option', { name: 'Northwind Bakery LLC (fake)' })).toBeVisible();
  await dialog.getByRole('option', { name: 'Northwind Bakery LLC (fake)' }).click();
  await expect(dialog.getByTestId('explain-answer')).toBeVisible();
});

test('R30: a run shows its status and counts first; the logs keep their filters for Back', async ({
  page,
}) => {
  await page.goto(`${base}/logs`);
  await page
    .getByRole('tablist', { name: 'Activity' })
    .getByRole('tab', { name: 'Failed' })
    .click({ timeout: 60_000 });
  await page.getByRole('combobox', { name: 'Date range' }).selectOption({ label: 'All Time' });
  await expect(page).toHaveURL(/tab=failed/);
  await expect(page).toHaveURL(/range=all/);
  const row = page.getByRole('row').filter({ hasText: 'Partial' }).first();
  await row.getByRole('button', { name: /^View / }).click();
  const details = page.getByTestId('log-details');
  // The counts sit with the status, before the details list and the step log.
  const counts = await details.getByTestId('run-action-counts').boundingBox();
  const steps = await details.getByTestId('action-log').boundingBox();
  expect(counts !== null && steps !== null && counts.y < steps.y).toBe(true);
  await page.goto(base);
  await page.goBack();
  await expect(
    page.getByRole('tablist', { name: 'Activity' }).getByRole('tab', { name: 'Failed' }),
  ).toHaveAttribute('aria-selected', 'true', { timeout: 60_000 });
  await expect(page.getByRole('combobox', { name: 'Date range' })).toHaveValue('');
});

test('R31: a template preview says what copies and what must be chosen, before Use Template', async ({
  page,
}) => {
  await page.goto(`${base}/templates`);
  await page.getByRole('searchbox', { name: 'Search automation templates' }).fill('Estimated Tax');
  await expect(page.getByTestId('template-table')).toContainText('Estimated Tax Payment Workflow');
  await page.getByRole('button', { name: 'Use template Estimated Tax Payment Workflow' }).click();
  const preview = page.getByTestId('template-preview');
  await expect(preview.getByTestId('template-copies')).toContainText('Trigger and timing');
  await expect(preview.getByTestId('template-choose')).toContainText('Assign To');
  await expect(preview.getByTestId('template-choose')).toContainText('Email Template');
  await expect(preview.getByTestId('template-flagged')).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  // A copy without its email template: the missing choice is flagged before activation.
  await page.getByRole('button', { name: 'Export Estimated Tax Payment Workflow' }).click();
  const file = JSON.parse(await page.getByTestId('exported').locator('pre').innerText());
  file.template.name = 'Copy without a template';
  for (const a of file.template.definition.actions as { type: string; config: object }[])
    if (a.type === 'SEND_EMAIL') a.config = {};
  await page.getByRole('button', { name: 'Import Template' }).click();
  await page.getByLabel('Template file').fill(JSON.stringify(file));
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Copy without a template imported.')).toBeVisible();
  await page
    .getByRole('searchbox', { name: 'Search automation templates' })
    .fill('Copy without a template');
  await expect(page.getByTestId('template-table')).toContainText('Copy without a template');
  await page.getByRole('button', { name: 'Use template Copy without a template' }).click();
  await expect(page.getByTestId('template-flagged')).toContainText(
    '1 choice is needed before this rule can be activated',
  );
  await expect(page.getByTestId('template-choose')).toContainText('Choose before activating');
  await page.getByTestId('template-preview-use').click();
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}\/edit$/);
  await expect(page.getByLabel('Rule Name *')).toHaveValue('Copy without a template');
});

test('R03: "On a date you choose" asks for its day, and the rule keeps it', async ({ page }) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Find a trigger').fill('date you choose');
  await page
    .getByTestId('trigger-results')
    .getByRole('button', { name: /On a date you choose/ })
    .click();
  await expect(page.getByLabel('Trigger Event *')).toHaveValue('client.on_date');
  const day = page.getByTestId('trigger-on-date');
  await expect(day).toBeVisible();
  await expect(
    page.getByText('once for each client that matches the conditions').first(),
  ).toBeVisible();
  await page.getByLabel('Rule Name *').fill('Chosen date follow-up');
  await page.getByRole('button', { name: 'Add Action' }).click();
  await day.fill('2026-12-31');
  await expect(day).toHaveValue('2026-12-31');
  await page.getByTestId('test-only').click();
  await expect(page.getByTestId('activate-review')).toContainText(
    'On a date you choose: 2026-12-31',
  );
});

test('R20: a trigger offset can use the firm calendar business days', async ({ page }) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Trigger Event *').selectOption({ label: 'Deadline Approaching' });
  await page.getByLabel('When *').selectOption('BEFORE');
  await page.getByLabel('Before *').fill('2');
  await page.getByLabel('Unit').selectOption('BUSINESS_DAY');
  await expect(page.getByTestId('trigger-sentence')).toHaveText(
    'Runs 2 business days before the due date. The firm calendar skips weekends and firm holidays and uses office hours.',
  );
});

test('R03: a custom event is confirmed for a client by its name, with no other record', async ({
  page,
}) => {
  await page.goto(base);
  await page.getByRole('button', { name: 'Confirm an External Event' }).click();
  const dialog = page.getByTestId('confirm-event');
  await dialog.getByLabel('Outcome *').selectOption({ label: 'Custom event confirmed' });
  // The client is the record: no Record list, and the reference is the event's name.
  await expect(dialog.getByLabel('Client')).toBeVisible();
  await expect(dialog.getByLabel('Record *')).toHaveCount(0);
  await expect(dialog.getByLabel('Event name *')).toBeVisible();
  await expect(dialog).toContainText('The name rules look for');
  await expect(dialog).toContainText('each one is confirmed once');
  const client = dialog.getByRole('combobox', { name: 'Client' });
  await client.fill('Northwind');
  await expect(dialog.getByRole('option', { name: 'Northwind Bakery LLC (fake)' })).toBeVisible();
  await dialog.getByRole('option', { name: 'Northwind Bakery LLC (fake)' }).click();
  await expect(client).toHaveValue('Northwind Bakery LLC (fake)');
});

test('#81: while the firm is paused a failed run is not run again, and the dialog says why', async ({
  page,
}) => {
  await page.goto(base);
  await page.getByRole('button', { name: 'Pause automations' }).click({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Resume automations' })).toBeVisible();
  // Inside the app: a reload would start the mock again.
  await page
    .getByRole('link', { name: /View (Full )?Logs|Automation Logs/i })
    .first()
    .click();
  await page.getByLabel('Status', { exact: true }).selectOption('failed');
  await page
    .getByTestId('logs-table')
    .getByRole('button', { name: /^View / })
    .first()
    .click();
  await page.getByTestId('rerun').click();
  await page.getByLabel('Why are you re-running it?').fill('Fake reason');
  await page.getByRole('dialog').getByRole('button', { name: 'Re-run' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'automations are paused, so nothing can be run again',
  );
  await shot(page, 'rerun-paused');
});
