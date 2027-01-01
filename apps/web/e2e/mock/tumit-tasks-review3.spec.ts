import { expect, type Page, test } from '@playwright/test';

// Octavia's Tasks Review 3 (firmivra-team#79), in mock mode as an Owner. The mock keeps its data
// in the page, so these tests move between pages by their links. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/tasks`;

function dueDateAfter(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}
/** The mock's first task: Prepare business plan draft (a reminder, a required step open). */
const FIRST = '0199c0f0-0a10-7000-8000-000000000001';
/** Collect 2025 financial statements: its engagement has no workspace page. */
const SECOND = '0199c0f0-0a10-7000-8000-000000000002';

async function chooseType(page: Page, name: string) {
  await page.getByLabel('Task type').click();
  await page
    .getByRole('listbox', { name: 'Task types' })
    .getByRole('option', { name, exact: true })
    .click();
}

async function chooseClient(page: Page, name: string) {
  const box = page.getByRole('combobox', { name: 'Client' });
  await box.click();
  await box.fill(name.split(' ')[0]!.toLowerCase());
  await page.getByRole('listbox', { name: 'Clients' }).getByRole('option', { name }).click();
}

async function openCreate(page: Page, title: string) {
  await page.goto(`${base}/new`);
  await expect(page.getByRole('heading', { name: 'Create Task' })).toBeVisible({ timeout: 60_000 });
  await page.getByLabel('Task Name *').fill(title);
  await chooseType(page, 'Tax Preparation');
  await chooseClient(page, 'Jamie Sample');
  await page.getByLabel('Assigned to').selectOption({ index: 1 });
  await page.locator('#tf-due').fill(dueDateAfter(30));
}

const actions = (page: Page) => page.getByRole('group', { name: 'Task actions' });

test('R07: the Tasks page has the plain title of the other pages, with no tile or slogan', async ({
  page,
}) => {
  await page.goto(base);
  const title = page.getByRole('heading', { level: 1, name: 'Tasks' });
  await expect(title).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('page-title')).toHaveText('Tasks');
  await expect(page.getByText('Stay organized')).toHaveCount(0);
  // The menu's collapse control stays on the page edge, raised.
  await expect(page.getByTestId('sidebar-toggle')).toBeVisible();
});

test('R08: Save Task is the one primary button; Draft and Template sit together; Cancel apart', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  const bar = page.getByTestId('task-form-actions');
  await expect(bar).toBeVisible({ timeout: 60_000 });
  const others = bar.getByRole('group', { name: 'Other ways to save' });
  await expect(others.getByRole('button')).toHaveText(['Save as Draft', 'Save as Template']);
  await expect(bar.getByRole('button').last()).toHaveText('Save Task');
  await expect(bar.getByTestId('task-save')).toHaveClass(/bg-action/);
  for (const name of ['Save as Draft', 'Save as Template'])
    await expect(others.getByRole('button', { name })).not.toHaveClass(/bg-action/);
  await expect(others.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
  await expect(bar.getByTestId('task-cancel')).not.toHaveClass(/bg-action/);

  await page.goto(`${base}/${FIRST}/edit`);
  await expect(bar.getByRole('button').last()).toHaveText('Save Changes', { timeout: 60_000 });
  await expect(others.getByRole('button')).toHaveText(['Save as Template']);
});

test('R01: Show to Client on a dropped file asks first, then shares it; after that it just switches', async ({
  page,
}) => {
  await openCreate(page, 'Send the signed letter (sample)');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Browse Files' }).click();
  await (
    await chooser
  ).setFiles([
    { name: 'letter.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 synthetic') },
  ]);
  await page.getByTestId('task-save').click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  const file = page.getByTestId('detail-attachments').getByRole('listitem');
  const name = (await file.getByRole('link').innerText()).trim();
  await expect(file).toContainText('Staff only');

  // Asked first: Cancel leaves it staff only.
  await file.getByRole('button', { name: 'Show to Client' }).click();
  const ask = page.getByRole('dialog', { name: 'Share this file with the client?' });
  await expect(ask).toContainText('This file is staff only in Firm Documents');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  await expect(file).toContainText('Staff only');

  await file.getByRole('button', { name: 'Show to Client' }).click();
  await ask.getByRole('button', { name: 'Share and Show to Client' }).click();
  // The task itself is not visible to the client: the message says when they will see the file.
  await expect(
    page.getByText(
      `${name} is set to show to the client and shared with them in Documents. They see it on this task once the task itself is visible to them`,
    ),
  ).toBeVisible();
  await expect(file).toContainText('Visible to client');

  // Shared now: the switch works both ways without asking again.
  await file.getByRole('button', { name: 'Make Staff Only' }).click();
  await expect(file).toContainText('Staff only');
  await file.getByRole('button', { name: 'Show to Client' }).click();
  await expect(file).toContainText('Visible to client');
  await expect(ask).toHaveCount(0);
});

// Lead follow-up (Dec 16): each reason a file can't be shared has its own code and words.
for (const [place, words] of [
  [
    'trash',
    "This file can't be shown to the client: it is in Trash. Restore it in Firm Documents first.",
  ],
  [
    'firm-folder',
    "This file can't be shown to the client: it is in a firm-only folder. Move it out of that folder in Firm Documents first.",
  ],
] as const)
  test(`R01: a file in ${place === 'trash' ? 'Trash' : 'a firm-only folder'} is refused with that reason`, async ({
    page,
  }) => {
    await page.addInitScript((p) => window.sessionStorage.setItem('fv-mock-task-doc', p), place);
    await openCreate(page, `Send the signed letter (${place}, sample)`);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Browse Files' }).click();
    await (
      await chooser
    ).setFiles([
      {
        name: 'letter.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 synthetic'),
      },
    ]);
    await page.getByTestId('task-save').click();
    await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    const file = page.getByTestId('detail-attachments').getByRole('listitem');
    await file.getByRole('button', { name: 'Show to Client' }).click();
    await page
      .getByRole('dialog', { name: 'Share this file with the client?' })
      .getByRole('button', { name: 'Share and Show to Client' })
      .click();
    await expect(page.getByText(words)).toBeVisible();
    await expect(file).toContainText('Staff only');
  });

test('R02: a service with no workspace opens the client’s service, from the task and the row', async ({
  page,
}) => {
  await page.goto(`${base}/${SECOND}`);
  const link = page.getByTestId('related-to').getByRole('link', { name: 'Financial Analysis' });
  await expect(link).toHaveAttribute(
    'href',
    /^\/clients\/[0-9a-f-]{36}\/services\?engagement=0199c0f0-0f10-7000-8000-000000000002/,
    { timeout: 60_000 },
  );
  await link.click();
  await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}\/services\?engagement=0199c0f0-0f10-/, {
    timeout: 60_000,
  });

  await page.goto(`${base}?view=all`);
  const title = 'Collect 2025 financial statements';
  await expect(page.getByTestId('task-table').getByTestId('task-link').first()).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  await page.getByRole('menuitem', { name: 'View Related Record' }).click();
  await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}\/services\?engagement=0199c0f0-0f10-/, {
    timeout: 60_000,
  });
});

test('R02: a task made on an older tax return opens that exact return, from the task and the row', async ({
  page,
}) => {
  // The tax mock's Q3 estimate of a client whose Q4 is open too: the engagement's newest return
  // is never the one this task is about.
  const returnId = '0199c1a0-0d00-7000-8000-000000000023';
  const exact = new RegExp(`^/tax-returns/${returnId}([?]|$)`);
  const title = 'Check the Q3 estimate (sample)';
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`http://app.localhost:${port}/tax-returns/${returnId}`);
  const upcoming = page.getByTestId('upcoming-tasks');
  await upcoming.getByRole('link', { name: 'Create Task' }).click({ timeout: 60_000 });
  // The task carries both the return's engagement and the return itself.
  await expect(page).toHaveURL(/[?&]engagementId=[0-9a-f-]{36}/, { timeout: 60_000 });
  await expect(page).toHaveURL(new RegExp(`[?&]taxReturnId=${returnId}`));
  await page.getByLabel('Task Name *').fill(title);
  await chooseType(page, 'Tax Preparation');
  await page.getByLabel('Assigned to').selectOption({ index: 1 });
  await page.locator('#tf-due').fill(dueDateAfter(30));
  await page.getByTestId('task-save').click();
  await expect(page).toHaveURL(new RegExp(`/tax-returns/${returnId}([?]|$)`), {
    timeout: 60_000,
  });
  await upcoming.getByRole('link', { name: title }).first().click({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}/, { timeout: 60_000 });

  // Related To: the engagement and the return both open this return, never the client's service.
  const related = page.getByTestId('related-to');
  await expect(related.getByRole('link')).toHaveCount(2, { timeout: 60_000 });
  for (const link of await related.getByRole('link').all())
    await expect(link).toHaveAttribute('href', exact);
  await expect(related.getByTestId('related-record-link')).toHaveCount(0);

  // View Related Record on the task's row opens the same return.
  await page.getByRole('link', { name: 'Tasks', exact: true }).first().click();
  await page.getByRole('tab', { name: 'All Tasks' }).click();
  await page.getByLabel('Search tasks').fill(title);
  await page.getByRole('button', { name: `Actions for ${title}` }).click({ timeout: 60_000 });
  await page.getByRole('menuitem', { name: 'View Related Record' }).click();
  await expect(page).toHaveURL(new RegExp(`/tax-returns/${returnId}([?]|$)`), {
    timeout: 60_000,
  });
  await expect(upcoming.getByRole('link', { name: title })).toBeVisible({ timeout: 60_000 });
});

test('R03 (DB): Convert carries the custom note into the series, and the series page shows it', async ({
  page,
}) => {
  const title = 'Planning follow-up (sample)';
  const note = 'Quarterly estimate letter (sample)';
  await openCreate(page, title);
  await page.getByLabel('Related to').selectOption('custom');
  await page.locator('#tf-related-note').fill(note);
  await page.getByTestId('related-note-save').click();
  await expect(page.getByTestId('related-note-text')).toHaveText(`Custom: ${note}`);
  await page.getByTestId('task-save').click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/, { timeout: 60_000 });

  await actions(page).getByRole('button', { name: 'Convert to Recurring' }).click();
  const dialog = page.getByRole('dialog', { name: 'Convert to Recurring' });
  // The note (and a tax plan, the same way) is no longer under "Not carried over".
  await expect(dialog.getByTestId('convert-carry-over')).toContainText(`Related ToCustom: ${note}`);
  await expect(dialog.getByTestId('convert-not-carried')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Convert' }).click();

  await expect(page).toHaveURL(/\/tasks\/recurring\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await expect(page.getByTestId('series-settings')).toContainText(`Custom: ${note}`);
});

test('R03, R04: Convert shows what carries over and what cannot; Completed lists the finished task', async ({
  page,
}) => {
  const title = 'Quarterly review (sample)';
  await openCreate(page, title);
  const related = page.getByLabel('Related to');
  const deadline = related.locator('optgroup[label="Deadline"] option').first();
  await expect(deadline).toBeAttached();
  const deadlineName = (await deadline.innerText()).replace(/ \(due .*\)$/, '');
  await related.selectOption((await deadline.getAttribute('value'))!);
  await page.getByTestId('task-save').click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/, { timeout: 60_000 });

  await actions(page).getByRole('button', { name: 'Convert to Recurring' }).click();
  const dialog = page.getByRole('dialog', { name: 'Convert to Recurring' });
  const carried = dialog.getByTestId('convert-carry-over');
  await expect(carried).toContainText('Task typeTax Preparation');
  await expect(carried).toContainText('ClientJamie Sample');
  await expect(carried).toContainText(`Title${title}`);
  // A deadline is one period's: it is named and stays on this first task (lead follow-up).
  const notCarried = dialog.getByTestId('convert-not-carried');
  await expect(notCarried).toContainText(`Related To: Deadline ${deadlineName}`);
  await expect(notCarried).toContainText(
    'The deadline. It is for one period, so it stays on this first task only.',
  );
  await dialog.getByRole('button', { name: 'Convert' }).click();

  await expect(page).toHaveURL(/\/tasks\/recurring\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await expect(page.getByTestId('series-settings')).toContainText('Tax Preparation');
  const status = page.getByLabel('Occurrence status');
  const rows = page.getByTestId('series-occurrences');
  await status.selectOption({ label: 'Completed' });
  await expect(rows).toContainText('No task of this series is completed yet.');
  await status.selectOption({ label: 'Made' });
  await rows.getByRole('link', { name: `Open task ${title}` }).click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/);
  await actions(page).getByRole('button', { name: 'Complete' }).click();
  await expect(page.getByText('Task completed.')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/tasks\/recurring\/[0-9a-f-]{36}$/);
  await page.getByLabel('Occurrence status').selectOption({ label: 'Completed' });
  await expect(rows.getByRole('link', { name: `Open task ${title}` })).toBeVisible();
  await expect(rows).toContainText('Completed');
});

test('R03: Convert explains why a tax return stays on the first task', async ({ page }) => {
  const returnId = '0199c1a0-0d00-7000-8000-000000000023';
  const title = 'Prepare the quarterly estimate (sample)';
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`http://app.localhost:${port}/tax-returns/${returnId}`);
  const upcoming = page.getByTestId('upcoming-tasks');
  await upcoming.getByRole('link', { name: 'Create Task' }).click({ timeout: 60_000 });
  await page.getByLabel('Task Name *').fill(title);
  await chooseType(page, 'Tax Preparation');
  await page.getByLabel('Assigned to').selectOption({ index: 1 });
  await page.locator('#tf-due').fill(dueDateAfter(30));
  await page.getByTestId('task-save').click();
  await expect(page).toHaveURL(new RegExp(`/tax-returns/${returnId}([?]|$)`), {
    timeout: 60_000,
  });
  await upcoming.getByRole('link', { name: title }).first().click({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}([?]|$)/, { timeout: 60_000 });

  await actions(page).getByRole('button', { name: 'Convert to Recurring' }).click();
  const notCarried = page.getByTestId('convert-not-carried');
  await expect(notCarried).toContainText(/Related To: Tax return \d{4}: The tax return\./);
  await expect(notCarried).toContainText(
    'The tax return. It is for one period, so it stays on this first task only.',
  );
});

for (const failure of [
  {
    mode: 'stale',
    message: 'Someone saved this task after you opened it. Reload and try again.',
  },
  {
    mode: 'network',
    message: "We can't reach Firmivra. Check your connection and try again.",
  },
]) {
  test(`B05: ${failure.mode} save keeps the typed changes and explains what happened`, async ({
    page,
  }) => {
    await page.addInitScript((mode) => {
      window.sessionStorage.setItem('fv-mock-task-update-failure', mode);
    }, failure.mode);
    await page.goto(`${base}/${FIRST}/edit`);

    const title = page.getByLabel('Task Name *');
    const description = page.getByLabel('Description');
    const typedTitle = `Keep this ${failure.mode} edit`;
    const typedDescription = `Draft description after ${failure.mode} failure`;
    await title.fill(typedTitle);
    await description.fill(typedDescription);
    await page.getByTestId('task-save').click();

    await expect(page.getByText(failure.message, { exact: true })).toBeVisible();
    await expect(title).toHaveValue(typedTitle);
    await expect(description).toHaveValue(typedDescription);
  });
}

test('R06: Duplicate starts with reminders and client visibility off; staff opt in with a preview', async ({
  page,
}) => {
  await page.goto(`${base}/${FIRST}`);
  await actions(page).getByRole('button', { name: 'Duplicate' }).click();
  const dialog = page.getByRole('dialog', { name: 'Duplicate Task' });
  const reminders = dialog.getByRole('checkbox', { name: 'Copy the reminders (1)' });
  await expect(reminders).not.toBeChecked({ timeout: 60_000 });
  await expect(dialog.getByTestId('duplicate-reminder-preview')).toHaveCount(0);
  await reminders.check();
  const preview = dialog.getByTestId('duplicate-reminder-preview');
  await expect(preview).toContainText('Goes to:');
  await expect(preview).toContainText('Kevin Martin');
  await expect(preview).toContainText('never the client');
  await expect(preview).toContainText('1 day before');
  await reminders.uncheck();
  await expect(preview).toHaveCount(0);
  await expect(
    dialog.getByRole('checkbox', { name: 'Show the copy to the client' }),
  ).toBeDisabled();
  await expect(dialog).toContainText('The original task is not visible to the client.');
  await dialog.getByRole('button', { name: 'Duplicate', exact: true }).click();

  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}\/edit$/, { timeout: 60_000 });
  expect(page.url()).not.toContain(FIRST);
  await page.getByTestId('task-cancel').click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('detail-reminders')).toContainText('No reminders.');
  await expect(page.getByTestId('detail-info')).toContainText('Client VisibleNo');
});

test('R09: the next step and any blocker sit at the top; a prerequisite stops Complete and says why', async ({
  page,
}) => {
  await page.goto(`${base}/${FIRST}`);
  const next = page.getByTestId('task-next-step');
  await expect(next).toContainText('Next: finish the checklist', { timeout: 60_000 });
  await expect(next).toContainText('1 required checklist item is open');

  const prerequisite = 'Schedule advisory meeting';
  await openCreate(page, 'Send the meeting notes (sample)');
  await page.getByRole('checkbox', { name: 'This task depends on another task' }).check();
  await page.getByLabel('Dependent task').selectOption({ label: prerequisite });
  await page.getByTestId('task-save').click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await expect(next).toHaveAttribute('data-kind', 'blocked');
  await expect(next.getByRole('heading')).toHaveText(`Blocked by ${prerequisite}`);
  await expect(next).toContainText('remove the prerequisite under Edit');
  await expect(actions(page).getByRole('button', { name: 'Complete' })).toBeDisabled();
  await next.getByRole('link', { name: `Open ${prerequisite}` }).click();
  await expect(page.getByTestId('task-title')).toHaveText(prerequisite);
});
