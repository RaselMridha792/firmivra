import { expect, test } from '@playwright/test';

// Compliance & Deadlines Review 3 (firmivra-team #91, part 2), in mock mode as an Owner
// (playwright.mock.config.ts). Each row clicks through the screen it changed. Fixed future dates
// only, so nothing depends on the day or the hour the spec runs.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/compliance`;

test('D05: the original, adjusted, extended filing and payment dates are labelled apart', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Deadline Name *').fill('D05 Partnership Return');
  await page.getByLabel('Client', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Government / Statutory').check();
  // 2031-03-15 is a Saturday.
  await page.locator('#df-due').fill('2031-03-15');
  await page.getByLabel('Payment Due Date').fill('2031-03-15');
  await page.getByTestId('deadline-save').click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}$/);

  const dates = page.getByTestId('detail-dates');
  await expect(dates.getByText('Original due date')).toBeVisible();
  await expect(page.getByTestId('due-original')).toContainText('Mar 15, 2031');
  await expect(page.getByTestId('due-original')).toContainText('It never changes.');
  await expect(page.getByTestId('due-adjusted')).toContainText('Mar 17, 2031');
  await expect(page.getByTestId('due-adjusted')).toContainText('falls on a weekend');
  await expect(page.getByTestId('due-extended')).toHaveAttribute('data-applies', 'no');
  await expect(page.getByTestId('due-extended')).toContainText('Does not apply');
  await expect(page.getByTestId('due-extended')).toContainText('No filing extension');
  await expect(page.getByTestId('due-payment')).toContainText('Mar 15, 2031');

  await page.getByRole('button', { name: 'File Extension' }).click();
  const dialog = page.getByRole('dialog', { name: 'File an Extension' });
  await expect(dialog.getByTestId('extension-payment-note')).toContainText(
    'Payment stays due on Mar 15, 2031.',
  );
  await dialog.getByLabel('Extended filing due date').fill('2031-09-15');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Extension filed.')).toBeVisible();
  await expect(page.getByTestId('due-extended')).toContainText('Sep 15, 2031');
  await expect(page.getByTestId('due-extended')).toContainText('extends the time to file only');
  await expect(page.getByTestId('due-original')).toContainText('Mar 15, 2031');
  await expect(page.getByTestId('due-payment')).toContainText('Mar 15, 2031');
  await expect(page.getByTestId('due-payment')).toContainText(
    'the filing extension does not extend the time to pay',
  );
});

test('P13: Save as Template saves one template, checks its fields and makes no deadline', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Deadline Name *').fill('P13 Annual Report');
  await page.locator('#df-due').fill('2031-04-15');
  await page.getByRole('button', { name: 'Save as Template' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save as Template' });
  await expect(dialog).toContainText('No deadline is created.');
  await expect(dialog.getByLabel('Template name *')).toHaveValue('P13 Annual Report template');
  await expect(dialog.getByLabel('Month')).toHaveValue('4');
  await expect(dialog.getByLabel('Day')).toHaveValue('15');

  await dialog.getByLabel('Template name *').fill('');
  await dialog.getByLabel('Month').selectOption('');
  await dialog.getByTestId('template-save').click();
  await expect(dialog).toContainText('Enter the template name');
  await expect(dialog).toContainText('Choose the month the deadline falls in');
  await expect(dialog).not.toContainText('Choose the day of the month');

  await dialog.getByLabel('Template name *').fill('P13 Annual Report template');
  await dialog.getByLabel('Month').selectOption('4');
  await dialog.getByTestId('template-save').click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByText('Template “P13 Annual Report template” saved. No deadline was created.'),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/compliance\/new$/);

  // In-app navigation keeps the mock's store: one template, and no deadline by that name.
  await page.getByRole('link', { name: 'Cancel' }).click();
  await page.getByRole('tab', { name: 'All Deadlines' }).click();
  await page.getByPlaceholder('Deadline, client or form').fill('P13 Annual Report');
  await expect(page.getByTestId('deadline-table')).toContainText('No deadlines');
  await page.getByRole('tab', { name: 'Recurring' }).click();
  const rows = page.getByTestId('recurring-rows');
  await rows.getByLabel('Search').fill('P13 Annual Report');
  await expect(rows.getByText('P13 Annual Report template')).toHaveCount(1);
});

test('P13: Add Deadline and its Save as Template dialog log no query error', async ({ page }) => {
  // The new-deadline form once asked its query for undefined, which TanStack Query logs as an
  // error (the Next.js dev overlay's "1 Issue").
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`${base}/new`);
  await expect(page.getByLabel('Deadline Name *')).toBeVisible();
  await page.getByRole('button', { name: 'Save as Template' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save as Template' });
  await dialog.getByTestId('template-save').click();
  await expect(dialog.locator('#tpl-month-error')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(errors.filter((e) => e.includes('Query data cannot be undefined'))).toEqual([]);
});

test('P15: an archived template leaves the pickers and comes back, the same record, on Restore', async ({
  page,
}) => {
  const NAME = 'Monthly Sales Tax Return';
  await page.goto(`${base}/recurring/new?tab=manage`);
  const manage = page.getByTestId('manage-rows');
  const actions = () => manage.getByRole('button', { name: `Actions for ${NAME}` });
  await expect(actions()).toBeVisible();
  await actions().click();
  // A template is never paused or ended, only archived.
  await expect(page.getByRole('menuitem', { name: 'Pause' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'End' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(page.getByText('Archived.', { exact: true })).toBeVisible();

  const tabs = page.getByRole('tablist', { name: 'Setup tabs' });
  await tabs.getByRole('tab', { name: 'Setup Recurring Deadline' }).click();
  await expect(page.getByTestId('quick-templates')).not.toContainText(NAME);
  await expect(
    page.getByLabel('Template', { exact: true }).locator('option', { hasText: NAME }),
  ).toHaveCount(0);

  await tabs.getByRole('tab', { name: 'Manage Existing Recurring' }).click();
  await manage.getByLabel('Status').selectOption('ARCHIVED');
  await actions().click();
  await expect(page.getByRole('menuitem', { name: 'Archive' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Restore' }).click();
  await expect(page.getByText(`${NAME} restored. It can be chosen again.`)).toBeVisible();
  await manage.getByLabel('Status').selectOption('ACTIVE');
  await expect(actions()).toBeVisible();

  await tabs.getByRole('tab', { name: 'Setup Recurring Deadline' }).click();
  await expect(page.getByTestId('quick-templates')).toContainText(NAME);
  await expect(
    page.getByLabel('Template', { exact: true }).locator('option', { hasText: NAME }),
  ).toHaveCount(1);
});

test('P08 / P40: Back from a deadline opened in At Risk returns to the same tab, client, range and risk', async ({
  page,
}) => {
  await page.goto(base);
  await page
    .getByTestId('card-risk')
    .getByRole('link', { name: /^View .+'s deadlines$/ })
    .first()
    .click();
  await expect(page).toHaveURL(/tab=all&range=ALL&client=[0-9a-f-]{36}&risk=/);
  await expect(page.getByTestId('risk-banner')).toContainText('is at risk:');
  const atRisk = page.url();
  const table = page.getByTestId('deadline-table');
  const link = table.getByTestId('deadline-link').first();
  const deadline = await link.innerText();

  // The deadline's name opens it; Back comes to this exact list.
  await link.click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}\?from=/);
  await expect(page.getByTestId('back-to-origin')).toContainText('Compliance & Deadlines');
  await page.getByTestId('back-to-origin').click();
  await expect(page).toHaveURL(atRisk);
  await expect(page.getByTestId('risk-banner')).toContainText('is at risk:');
  await expect(page.getByRole('tab', { name: 'All Deadlines' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByLabel('Date Range')).toHaveValue('ALL');

  // View in the row's menu keeps the same way back.
  await table.getByRole('button', { name: `Actions for ${deadline}` }).click();
  await page.getByRole('menuitem', { name: 'View' }).click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}\?from=/);
  await page.getByTestId('back-to-origin').click();
  await expect(page).toHaveURL(atRisk);
});

test('P39: a keyboard Save with errors moves the focus to the first wrong field, messages kept', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  const save = page.getByTestId('deadline-save');
  await save.focus();
  await page.keyboard.press('Enter');
  const name = page.getByLabel('Deadline Name *');
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Enter the deadline name', { exact: true })).toBeVisible();
  await expect(page.getByText('Choose a client', { exact: true })).toBeVisible();
  await expect(page.getByText('Choose the due date', { exact: true })).toBeVisible();

  await name.fill('P39 Annual Report');
  await save.focus();
  await page.keyboard.press('Enter');
  const client = page.getByLabel('Client', { exact: true });
  await expect(client).toBeFocused();
  await expect(client).toHaveAttribute('aria-invalid', 'true');
  await expect(client).toHaveAttribute('aria-describedby', 'df-client-error');
  await expect(page.locator('#df-client-error')).toHaveText('Choose a client');
  await expect(page.getByText('Enter the deadline name')).toHaveCount(0);

  await client.selectOption({ index: 1 });
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#df-due')).toBeFocused();
});

test('P39: Recurring setup and Save as Template focus the first wrong field too', async ({
  page,
}) => {
  await page.goto(`${base}/recurring/new`);
  const save = page.getByTestId('recurring-save');
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Deadline Name *')).toBeFocused();

  await page.goto(`${base}/new`);
  await page.getByRole('button', { name: 'Save as Template' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save as Template' });
  await dialog.getByLabel('Template name *').fill('P39 template');
  await dialog.getByTestId('template-save').focus();
  await page.keyboard.press('Enter');
  const month = dialog.getByLabel('Month');
  await expect(month).toBeFocused();
  await expect(month).toHaveAttribute('aria-describedby', 'tpl-month-error');
  await expect(dialog.locator('#tpl-month-error')).toHaveText(
    'Choose the month the deadline falls in',
  );
});

test('D05: a firm deadline on a weekend is due that day, not moved', async ({ page }) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Deadline Name *').fill('D05 Internal Review');
  await page.getByLabel('Client', { exact: true }).selectOption({ index: 1 });
  await page.locator('#df-due').fill('2031-03-15');
  await page.getByTestId('deadline-save').click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('headline-official')).toHaveText('Mar 15, 2031');
  await expect(page.getByTestId('due-adjusted')).toContainText('never moved off a weekend');
});

test('Red-N1: the header leads with the official due date, the owner, status and next action', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Deadline Name *').fill('N1 Partnership Return');
  await page.getByLabel('Client', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Government / Statutory').check();
  // 2031-03-15 is a Saturday: officially due Monday the 17th.
  await page.locator('#df-due').fill('2031-03-15');
  await page.getByTestId('deadline-save').click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}$/);

  const head = page.getByTestId('deadline-headline');
  await expect(head.getByTestId('headline-official')).toHaveText('Mar 17, 2031');
  await expect(head).toContainText('Moved off a weekend from Mar 15, 2031.');
  // The 15th is only the date before the move, never a target the firm chose.
  await expect(head.getByTestId('headline-target')).toContainText('Same as the official due date');
  await expect(head.getByTestId('headline-owner')).toContainText('Unassigned');
  await expect(head.getByTestId('headline-action')).toContainText('Assign an owner');
  // Added from the form as it opens: the firm's default reminders (D04).
  await expect(head.getByTestId('headline-reminder')).toContainText('before');
  // The date history stays below, with the four due dates.
  await expect(page.getByTestId('due-original')).toContainText('Mar 15, 2031');

  await page.getByRole('button', { name: 'Waiting on Client' }).click();
  await expect(head.getByTestId('headline-action')).toContainText('Follow up with the client');
});

test('Red-N2: the At Risk queue says why, who and what next, and filters without opening a record', async ({
  page,
}) => {
  // A new deadline due in three days has no owner yet: at risk inside the 7-day window whatever
  // the hour, as Unassigned.
  const inThreeDays = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  await page.goto(`${base}/new`);
  await page.getByLabel('Deadline Name *').fill('N2 Unowned Filing');
  await page.getByLabel('Client', { exact: true }).selectOption({ index: 1 });
  await page.locator('#df-due').fill(inThreeDays);
  await page.getByTestId('deadline-save').click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}$/);
  await page.getByRole('link', { name: /^Back to Compliance/ }).click();

  const queue = page.getByTestId('at-risk-queue');
  const rows = queue.getByTestId('queue-rows');
  await expect(rows.locator('li').first()).toBeVisible();
  await expect(queue.getByTestId('queue-count-ALL')).toHaveText(/\(\d+\)/);

  await queue.getByRole('button', { name: /^Past Due/ }).click();
  await expect(page).toHaveURL(/[?&]queue=OVERDUE/);
  await expect(queue.getByRole('button', { name: /^Past Due/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const overdue = rows.locator('li');
  await expect(overdue.first()).toBeVisible();
  for (const row of await overdue.all()) {
    await expect(row.getByText('Past Due', { exact: true })).toBeVisible();
    await expect(row.getByTestId('queue-action')).toHaveText(
      'File it or file an extension: it is past due',
    );
    await expect(row.getByTestId('queue-owner')).not.toBeEmpty();
  }

  await queue.getByRole('button', { name: /^Unassigned/ }).click();
  await expect(page).toHaveURL(/[?&]queue=UNASSIGNED/);
  await expect(queue.getByTestId('queue-count-UNASSIGNED')).toHaveText('(1)');
  const unowned = rows.locator('li');
  await expect(unowned).toHaveCount(1);
  await expect(unowned.getByTestId('queue-link')).toHaveText('N2 Unowned Filing');
  await expect(unowned.getByTestId('queue-owner')).toHaveText('Unassigned');
  await expect(unowned.getByText('No owner', { exact: true })).toBeVisible();
  await expect(unowned.getByTestId('queue-action')).toHaveText('Assign an owner');

  // Opening a deadline from the queue and coming Back keeps the filter.
  await queue.getByRole('button', { name: /^Past Due/ }).click();
  await expect(page).toHaveURL(/[?&]queue=OVERDUE/);
  const firstOverdue = rows.locator('li').first();
  await expect(firstOverdue.getByText('Past Due', { exact: true })).toBeVisible();
  const list = page.url();
  await firstOverdue.getByTestId('queue-link').click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}\?from=/);
  await page.getByTestId('back-to-origin').click();
  await expect(page).toHaveURL(list);
  await expect(queue.getByRole('button', { name: /^Past Due/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('Red-N3: Why? names the rule, the client inputs, a missing field and the date source', async ({
  page,
}) => {
  await page.goto(`${base}/recurring/new?tab=rules`);
  await page
    .getByRole('button', { name: 'Why Form 1065 Partnership Return for Taylor Construction LLC' })
    .click();
  let dialog = page.getByRole('dialog', { name: 'Why this deadline was suggested' });
  await expect(dialog.getByTestId('explain-rule')).toContainText('version');
  await expect(dialog).toContainText('Multi-member LLC taxed as a partnership.');
  const entity = dialog.getByTestId('explain-input-ENTITY_TYPE');
  await expect(entity).toContainText('Entity type');
  await expect(entity).toContainText('Rule asks: One of:');
  await expect(
    entity.getByRole('link', { name: 'Update in Edit Client > Entity type' }),
  ).toBeVisible();
  await expect(dialog.getByTestId('explain-missing')).toHaveCount(0);
  await expect(dialog.getByTestId('explain-source')).toContainText(
    'from the library entry “Form 1065 Partnership Return”',
  );
  await expect(dialog.getByRole('link', { name: 'Official source' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();

  await page
    .getByRole('button', { name: 'Why Form 1065 Partnership Return for Nova Creations' })
    .click();
  dialog = page.getByRole('dialog', { name: 'Why this deadline was suggested' });
  const missing = dialog.getByTestId('explain-missing');
  await expect(missing).toContainText('Entity type is not recorded. Update it in');
  const fix = missing.getByRole('link', { name: 'Edit Client > Entity type' });
  await expect(fix).toHaveAttribute('href', /\/clients\/[0-9a-f-]{36}\?edit=1/);
  await expect(dialog.getByTestId('explain-input-ENTITY_TYPE')).toContainText('Not recorded');
});

test('Red-N4: an edit of the dates shows what changes or stays before it is saved', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Deadline Name *').fill('N4 Sales Tax Return');
  await page.getByLabel('Client', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Government / Statutory').check();
  await page.locator('#df-due').fill('2031-04-15');
  await page.getByTestId('deadline-save').click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}$/);
  const detail = page.url();

  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await page.locator('#df-due').fill('2031-04-22');
  // No statutory date is on file: the save keeps Apr 15 as it, so moving the date asks why.
  await page.getByLabel('Reason for changing the statutory date *').fill('Filed a week later');
  await page.getByTestId('deadline-save').click();
  const dialog = page.getByRole('dialog', { name: 'Review Changes' });
  await expect(dialog.getByTestId('preview-scope')).toContainText('This deadline only');
  const dates = dialog.getByTestId('preview-dates');
  await expect(dates).toContainText('Due date');
  await expect(dates).toContainText('Apr 15, 2031 → Apr 22, 2031');
  await expect(dates.getByText('Changes', { exact: true })).toBeVisible();
  const statutory = dates.locator('li', { hasText: 'Statutory date' });
  await expect(statutory).toContainText('None → Apr 15, 2031');
  await expect(statutory.getByText('Added', { exact: true })).toBeVisible();
  // The firm's default reminders (D04), counted from the new date.
  await expect(dialog.getByTestId('preview-reminders').locator('li').first()).toBeVisible();
  await expect(dialog).toContainText('No open tasks are linked.');

  // Back to Editing saves nothing and keeps what was typed.
  await dialog.getByRole('button', { name: 'Back to Editing' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#df-due')).toHaveValue('2031-04-22');

  await page.getByTestId('deadline-save').click();
  await dialog.getByTestId('preview-continue').click();
  await expect(page).toHaveURL(detail);
  await expect(page.getByTestId('due-original')).toContainText('Apr 15, 2031');
  await expect(page.getByTestId('headline-target')).toContainText('Apr 22, 2031');

  // An edit that changes no date or reminder saves without a preview. The saved reason shows but
  // is not sent again (the API takes one only with a moved date).
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(page.getByTestId('saved-override-reason')).toContainText('Filed a week later');
  await page.getByLabel('Description').fill('N4 description only');
  await page.getByTestId('deadline-save').click();
  await expect(page).toHaveURL(detail);
});

test('Red-N4: after an extension, the review says reminders count from the extended filing date', async ({
  page,
}) => {
  // A seeded open deadline with reminders 7 days and 1 day before.
  await page.goto(`${base}/0199c0f0-2d00-7000-8000-000000000001`);
  await page.getByRole('button', { name: 'File Extension' }).click();
  const extension = page.getByRole('dialog', { name: 'File an Extension' });
  await extension.getByLabel('Extended filing due date').fill('2031-09-15');
  await extension.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Extension filed.')).toBeVisible();

  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await page.locator('#df-due').fill('2031-03-12');
  await page.getByLabel('Reason for changing the statutory date *').fill('Filed early');
  await page.getByTestId('deadline-save').click();
  const dialog = page.getByRole('dialog', { name: 'Review Changes' });
  await expect(dialog.getByTestId('preview-reminders-from')).toHaveText(
    'Reminders count from the extended filing date, Sep 15, 2031, which this change does not move.',
  );
  const reminders = dialog.getByTestId('preview-reminders');
  const week = reminders.locator('li', { hasText: '7 days before' });
  await expect(week).toContainText('Sep 8, 2031');
  await expect(week.getByText('Stays', { exact: true })).toBeVisible();
  await expect(reminders.locator('li', { hasText: '1 day before' })).toContainText('Sep 14, 2031');
  await dialog.getByRole('button', { name: 'Back to Editing' }).click();
  await expect(dialog).toBeHidden();
});

test('Red-N4: a recurring schedule change shows the next dates now and after, before saving', async ({
  page,
}) => {
  await page.goto(`${base}/recurring/new?edit=0199c0f0-3e00-7000-8000-000000000001`);
  await expect(page.getByLabel('Deadline Name')).not.toHaveValue('');
  const day = page.getByLabel('Day of Month');
  const was = await day.inputValue();
  await day.selectOption(was === '20' ? '21' : '20');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  const dialog = page.getByRole('dialog', { name: 'Review Schedule Change' });
  await expect(dialog).toContainText('the deadlines already made keep their dates');
  await expect(dialog.getByTestId('schedule-before').locator('li').first()).toBeVisible();
  await expect(dialog.getByTestId('schedule-after').locator('li').first()).toBeVisible();
  await expect(dialog.getByTestId('schedule-before')).not.toHaveText(
    (await dialog.getByTestId('schedule-after').innerText()).trim(),
  );
  await dialog.getByRole('button', { name: 'Back to Editing' }).click();
  await expect(page).toHaveURL(/edit=/);
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await dialog.getByTestId('schedule-continue').click();
  await expect(page).toHaveURL(/tab=manage&saved=/);
});

test('Red-N4: a due date after the extended filing date is warned about and cannot be saved', async ({
  page,
}) => {
  await page.goto(`${base}/0199c0f0-2d00-7000-8000-000000000001`);
  await page.getByRole('button', { name: 'File Extension' }).click();
  const extension = page.getByRole('dialog', { name: 'File an Extension' });
  await extension.getByLabel('Extended filing due date').fill('2031-09-15');
  await extension.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Extension filed.')).toBeVisible();
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await page.locator('#df-due').fill('2031-09-16');
  await page.getByLabel('Reason for changing the statutory date *').fill('Fake: too late');
  await page.getByTestId('deadline-save').click();
  const dialog = page.getByRole('dialog', { name: 'Review Changes' });
  await expect(dialog.getByTestId('preview-after-extended')).toContainText(
    'after the extended filing date, Sep 15, 2031, so it cannot be saved',
  );
  await expect(dialog.getByTestId('preview-continue')).toBeDisabled();
});

test('Red-N4: a reminder or task change of a recurring deadline is reviewed too', async ({
  page,
}) => {
  await page.goto(`${base}/recurring/new?edit=0199c0f0-3e00-7000-8000-000000000001`);
  await expect(page.getByLabel('Deadline Name')).not.toHaveValue('');
  const escalate = page.getByLabel('Escalate to manager if past due');
  const was = await escalate.isChecked();
  await escalate.setChecked(!was);
  await page.getByTestId('reminders').getByRole('spinbutton').first().fill('21');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  const dialog = page.getByRole('dialog', { name: 'Review Schedule Change' });
  const settings = dialog.getByTestId('schedule-settings');
  await expect(settings.locator('li', { hasText: 'Reminders' })).toContainText('21 days before');
  await expect(settings.locator('li', { hasText: 'Escalate if past due' })).toContainText(
    was ? 'On → Off' : 'Off → On',
  );
  // The schedule itself is the same before and after.
  await expect(dialog.getByTestId('schedule-after')).toHaveText(
    await dialog.getByTestId('schedule-before').innerText(),
    { useInnerText: true },
  );
  await dialog.getByTestId('schedule-continue').click();
  await expect(page).toHaveURL(/tab=manage&saved=/);
});

test('Red-N3 / R08: Why? explains a fiscal year-end date; saving the year-end and generating again corrects it', async ({
  page,
}) => {
  const RULE = 'Partnership and multi-member LLC return';
  const generate = () =>
    page
      .getByTestId('rules-tab')
      .getByRole('button', { name: `Generate suggestions for ${RULE}` })
      .click();
  // A deadline of Acme's, whose page has its fiscal year (in-app steps keep the mock's store).
  await page.goto(`${base}/new`);
  await page.getByLabel('Deadline Name *').fill('R08 Annual Report');
  await page
    .getByLabel('Client', { exact: true })
    .selectOption({ label: 'Acme Widgets LLC (fake)' });
  await page.locator('#df-due').fill('2031-04-15');
  await page.getByTestId('deadline-save').click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('detail-fiscal-year')).toContainText('a business goes to review');
  const openRules = async () => {
    await page.getByTestId('deadline-activity').click();
    await page.getByRole('tab', { name: 'Applicability Rules' }).click();
  };
  await openRules();
  await generate();
  const unknown = page
    .getByTestId('generate-results')
    .locator('tr[data-basis="UNKNOWN"]', { hasText: 'Acme Widgets LLC (fake)' });
  await expect(unknown).toContainText('Needs review');
  const review = page
    .getByRole('region', { name: 'Suggested deadlines' })
    .getByRole('row')
    .filter({ hasText: 'Acme Widgets LLC (fake)' })
    .filter({ hasText: 'fiscal year-end unknown' });
  await review.getByRole('button', { name: /^Why / }).click();
  const dialog = page.getByRole('dialog', { name: 'Why this deadline was suggested' });
  await expect(dialog.getByTestId('explain-missing')).toContainText(
    'Fiscal year end is not recorded. Update it in',
  );
  await expect(
    dialog
      .getByTestId('explain-missing')
      .getByRole('link', { name: 'Edit Client > Fiscal year end' }),
  ).toHaveAttribute('href', /\/clients\/[0-9a-f-]{36}\?edit=1/);
  await expect(dialog.getByTestId('explain-source')).toContainText(
    'calculated from the calendar year until the client’s fiscal year-end is saved',
  );
  await expect(dialog.getByTestId('explain-body')).not.toContainText('no conditions');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  // Generating again with nothing saved adds nothing.
  await generate();
  await expect(review).toHaveCount(1);

  await page.getByTestId('back-to-origin').click();
  const card = page.getByTestId('detail-fiscal-year');
  await card.getByRole('button', { name: 'Edit Fiscal Year' }).click();
  const year = page.getByRole('dialog', { name: 'Edit Fiscal Year' });
  await year.getByLabel('Fiscal year ends in').selectOption('6');
  await year.getByLabel('Day').fill('30');
  await year.getByRole('button', { name: 'Save' }).click();
  await expect(card).toContainText('June 30');

  // The old date is refused, then replaced by the one from the saved year-end.
  await openRules();
  await review.getByRole('button', { name: /^Confirm / }).click();
  await expect(page.getByText('Generate the rule’s suggestions again')).toBeVisible();
  await generate();
  await expect(review).toHaveCount(0);
  await expect(
    page.getByTestId('generate-results').getByRole('row', { name: /Acme Widgets/ }),
  ).toContainText('Sep 15');
});

test('P08: Back from the Tax Calendar returns to its month and day, and survives Edit and Save', async ({
  page,
}) => {
  await page.goto(base);
  await page.getByRole('button', { name: 'Tax Calendar' }).click();
  await expect(page).toHaveURL(/[?&]view=tax-calendar/);
  const calendar = page.getByTestId('tax-calendar');
  // Pick the known open seed deadline, regardless of the current month's day layout. Choosing
  // an arbitrary date could land on one of the completed seed deadlines, whose edit form is
  // intentionally read-only until it is reopened.
  const openTitles = [
    'Q3 Estimated Tax Payment',
    'Form 1065 Partnership Return',
    'Annual Registration',
    'Form 1120-S S Corporation Return',
    'Quarterly Payroll Tax Deposit',
    'Q4 Estimated Tax Payment',
    'Form 940 Annual Unemployment Tax',
    'Document Request Cut-off',
    'Form 1040 Individual Return',
  ];
  const findOpenDeadline = async () => {
    const gridMonth = await calendar.getByRole('grid').getAttribute('aria-label');
    for (const title of openTitles) {
      const candidate = calendar.getByRole('button', { name: new RegExp(`${title},`) });
      if ((await candidate.count()) === 0) continue;
      const dayLabel = await candidate
        .locator('xpath=ancestor::*[@role="gridcell"][1]')
        .getAttribute('aria-label');
      const eventMonth = dayLabel
        ? new Date(dayLabel).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
        : undefined;
      if (eventMonth === gridMonth) return { title, button: candidate };
    }
    return undefined;
  };
  await expect
    .poll(async () => Boolean(await findOpenDeadline()), {
      message: 'an open seeded deadline should appear in the current month',
    })
    .toBe(true);
  const openDeadline = await findOpenDeadline();
  if (!openDeadline) throw new Error('No open seeded deadline appeared in the current month.');
  await expect(openDeadline.button).toBeVisible();
  const eventDay = openDeadline.button.locator('xpath=ancestor::*[@role="gridcell"][1]');
  await eventDay.getByRole('button').first().click();
  await expect(page).toHaveURL(/[?&]calDay=\d{4}-\d{2}-\d{2}/);
  const from = page.url();
  await calendar.getByRole('link', { name: openDeadline.title, exact: true }).click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}\?from=/);
  const detail = page.url();

  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(page).toHaveURL(/\/edit\?from=/);
  await page.getByLabel('Description').fill('P08 edited from the calendar');
  await page.getByTestId('deadline-save').click();
  await expect(page).toHaveURL(detail);
  await expect(page.getByTestId('deadline-detail')).toContainText('P08 edited from the calendar');
  await page.getByTestId('back-to-origin').click();
  await expect(page).toHaveURL(from);
  await expect(calendar).toBeVisible();
  // Another view closes it.
  await page.getByRole('tab', { name: 'All Deadlines' }).click();
  await expect(page).not.toHaveURL(/view=tax-calendar/);
  await expect(calendar).toBeHidden();
});
