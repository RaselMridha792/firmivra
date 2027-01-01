import { expect, test } from '@playwright/test';

// R56: the Automations module in mock mode (playwright.mock.config.ts runs every module on mock
// data, as an Owner). 12 rules (10 active, one paused, one draft with no template chosen), 60 runs.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/automations`;

test('Overview: five cards, categories, the rules, how it works, templates and quick actions', async ({
  page,
}) => {
  await page.goto(base);
  await expect(page.getByRole('heading', { name: 'Automation', level: 1 })).toBeVisible();
  await expect(page.getByTestId('automation-kpis').getByRole('listitem')).toHaveCount(5);
  await expect(page.getByTestId('categories')).toContainText('All Automations');
  await expect(page.getByTestId('rules-table').getByTestId('rule-link').first()).toBeVisible();
  for (const id of ['how', 'popular', 'quick', 'tip', 'recent-activity']) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
  await expect(
    page.getByTestId('popular').getByRole('button', { name: /^Use template/ }),
  ).toHaveCount(6);
});

test('Filters, categories and the on or off switch', async ({ page }) => {
  await page.goto(base);
  await page
    .getByTestId('categories')
    .getByRole('button', { name: /Compliance/ })
    .click();
  await expect(page.getByTestId('rules-table')).toContainText('Mark Overdue & Notify');
  await expect(page.getByTestId('rules-table')).not.toContainText('Document Upload Notification');
  await page
    .getByTestId('categories')
    .getByRole('button', { name: /All Automations/ })
    .click();
  await page.getByRole('searchbox', { name: 'Search rules' }).fill('document upload');
  await expect(page.getByTestId('rules-table').getByTestId('rule-link')).toHaveCount(1);
  await page.getByRole('switch', { name: 'Document Upload Notification is on' }).click();
  await expect(
    page.getByRole('switch', { name: 'Document Upload Notification is off' }),
  ).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search rules' }).fill('new lead');
  await page.getByRole('switch', { name: 'New Lead Follow-Up (draft) is off' }).click();
  await expect(
    page.getByText('This rule is not ready to turn on. Fix the checks first.'),
  ).toBeVisible();
});

test('Row menu: test, duplicate, archive', async ({ page }) => {
  const table = page.getByTestId('rules-table');
  const pick = async (rule: string, item: string) => {
    await expect(table).toHaveAttribute('aria-busy', 'false');
    await page.getByRole('button', { name: `Actions for ${rule}` }).click();
    await expect(page.getByRole('menuitem', { name: item })).toBeVisible();
    await page.getByRole('menuitem', { name: item }).click();
  };
  await page.goto(base);
  // By name, so the rule is on the first page however the list is ordered.
  await page.getByRole('searchbox', { name: 'Search rules' }).fill('extension reminder');
  await expect(table).toHaveAttribute('aria-busy', 'false');
  await expect(
    page.getByRole('button', { name: 'Actions for Send Extension Reminder' }),
  ).toBeVisible({ timeout: 60_000 });
  await pick('Send Extension Reminder', 'Test');
  await expect(page.getByTestId('preview-panel')).toContainText('matching record');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await pick('Send Extension Reminder', 'Archive');
  await expect(page.getByText('Send Extension Reminder archived.')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search rules' }).fill('mark overdue');
  await expect(table).toHaveAttribute('aria-busy', 'false');
  await pick('Mark Overdue & Notify', 'Duplicate');
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}\/edit$/);
  await expect(page.getByLabel('Rule Name *')).toHaveValue('Mark Overdue & Notify (Copy)');
});

test('Row menu stays open while changing a filter refetches the rules', async ({ page }) => {
  await page.goto(base);
  await page.getByRole('tab', { name: 'Manage Rules' }).click();
  const table = page.getByTestId('rules-table');
  await page.getByRole('button', { name: 'Actions for Document Upload Notification' }).click();
  const pause = page.getByRole('menuitem', { name: 'Pause' });
  await expect(pause).toBeVisible();
  await page.getByLabel('Status').selectOption('ACTIVE');
  await expect(table).toHaveAttribute('aria-busy', 'false');
  await expect(pause).toBeVisible();
});

test('Builder: validation, a full rule, the live review and activation', async ({ page }) => {
  await page.goto(`${base}/new`);
  await expect(page.getByTestId('builder-title')).toHaveText('Create Automation Rule');
  await page.getByTestId('save-activate').click();
  await expect(page.getByText('Enter the rule name')).toBeVisible();
  await page.getByLabel('Trigger Event *').selectOption({ label: 'Deadline Approaching' });
  await page.getByLabel('When *').selectOption('BEFORE');
  await page.getByLabel('Before *').fill('14');
  await page.getByRole('button', { name: 'Add Condition' }).click();
  await page.getByLabel('Condition 1 value').selectOption({ label: 'Business Client' });
  await page.getByRole('button', { name: 'Add Action' }).click();
  const action = page.getByLabel('Action 1', { exact: true });
  await action.selectOption('SEND_EMAIL');
  // Texts to clients can't be sent yet, so the builder does not offer them.
  await expect(action.locator('option[value="SEND_CLIENT_SMS"]')).toHaveCount(0);
  await expect(page.getByTestId('preview-panel')).toContainText('choose email template');
  await page.getByLabel('Action 1: Email Template *').selectOption({ index: 1 });
  await expect(page.getByTestId('preview-panel')).toContainText('All checks passed');
  await expect(page.getByTestId('trigger-hint')).toContainText('14 days before due date');
  await expect(page.getByTestId('affects')).toContainText('24');
  await page.getByRole('button', { name: /View Matching Clients/ }).click();
  await expect(page.getByTestId('matching').getByRole('listitem').first()).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByLabel('Rule Name *').fill('Business Reminder – 14 Days');
  await page.getByLabel('Missed-run policy').selectOption('SKIP');
  await expect(page.getByTestId('rule-summary')).toContainText('Business Reminder – 14 Days');
  await page.getByTestId('save-activate').click();
  // Automations Review 3 R27: activation goes through one review first.
  await page.getByTestId('review-activate').click();
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}\/edit$/);
  await expect(page.getByTestId('rule-summary')).toContainText('Active');
  await expect(page.getByLabel('Missed-run policy')).toHaveValue('SKIP');
});

test('Builder: an action with no template blocks activation', async ({ page }) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Trigger Event *').selectOption({ label: 'Deadline Approaching' });
  await page.getByRole('button', { name: 'Add Action' }).click();
  await page.getByLabel('Action 1', { exact: true }).selectOption('SEND_EMAIL');
  await page.getByLabel('Rule Name *').fill('Needs a template');
  await page.getByTestId('save-activate').click();
  await expect(
    page.getByText('This rule is not ready to turn on. Fix the checks first.'),
  ).toBeVisible();
});

test('Logs: counts, a failed run, its error and a re-run', async ({ page }) => {
  await page.goto(`${base}/logs`);
  await expect(page.getByTestId('log-kpis').getByRole('listitem')).toHaveCount(5);
  await page.getByLabel('Status', { exact: true }).selectOption('failed');
  await expect(page.getByTestId('logs-table')).toContainText('Failed');
  await page
    .getByTestId('logs-table')
    .getByRole('button', { name: /^View / })
    .first()
    .click();
  await expect(page.getByTestId('run-error')).toContainText('Email could not be delivered.');
  await page.getByTestId('rerun').click();
  await page.getByLabel('Why are you re-running it?').fill('Client fixed the address');
  await page.getByRole('dialog').getByRole('button', { name: 'Re-run' }).click();
  await expect(page.getByText('Run repeated.')).toBeVisible();
  await page.getByTestId('export-logs').click();
  await expect(page.getByText(/automation-logs\.csv: \d+ runs? exported/)).toBeVisible();
  await page.getByRole('button', { name: 'View Automation Settings' }).click();
  await page.getByLabel('Prevent duplicates (days)').fill('10');
  await page.getByLabel('Default missed-run policy').selectOption('REPLAY_WINDOW');
  await page.getByLabel('Replay window (days)').fill('14');
  await page.getByLabel('Rule conflict policy').selectOption('SKIP_BOTH');
  await page.getByRole('button', { name: 'Save Settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await page.getByRole('button', { name: 'View Automation Settings' }).click();
  await expect(page.getByLabel('Default missed-run policy')).toHaveValue('REPLAY_WINDOW');
  await expect(page.getByLabel('Replay window (days)')).toHaveValue('14');
  await expect(page.getByLabel('Rule conflict policy')).toHaveValue('SKIP_BOTH');
  await page.getByRole('button', { name: 'Cancel' }).click();
});

test('R13: pause banner and choose what to do with the backlog on resume', async ({ page }) => {
  await page.goto(base);
  await page.getByRole('button', { name: 'Pause automations' }).click();
  await expect(page.getByTestId('firm-automation-pause-banner')).toContainText(
    'Automations are paused.',
  );
  await page.getByRole('button', { name: 'Resume automations' }).click();
  const dialog = page.getByRole('dialog', { name: 'Resume Automations' });
  await dialog.getByRole('radio', { name: 'Skip actions due during the pause' }).check();
  await dialog.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(page.getByTestId('firm-automation-pause-banner')).toHaveCount(0);
});

test('Templates: use one, export and import', async ({ page }) => {
  await page.goto(`${base}/templates`);
  await expect(page.getByTestId('template-table')).toContainText('Estimated Tax Payment Workflow');
  await page.getByRole('button', { name: 'Export Payroll Tax Filing Workflow' }).click();
  await expect(page.getByTestId('exported')).toContainText('firmivra.automation-template');
  const text = await page.getByTestId('exported').locator('pre').innerText();
  const file = JSON.parse(text);
  file.template.name = 'Imported copy';
  await page.getByRole('button', { name: 'Import Template' }).click();
  await page.getByLabel('Template file').fill(JSON.stringify(file));
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported copy imported.')).toBeVisible();
  await page.getByRole('button', { name: 'Use template Imported copy' }).click();
  // Automations Review 3 R31: a preview of what copies comes first.
  await page.getByTestId('template-preview-use').click();
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}\/edit$/);
  await expect(page.getByLabel('Rule Name *')).toHaveValue('Imported copy');
});

test('No sideways scroll at 375 px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  for (const path of ['', '/new', '/logs', '/templates']) {
    await page.goto(`${base}${path}`);
    await expect(page.locator('h1').first()).toBeVisible();
    await page.waitForTimeout(800);
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over, path || 'overview').toBeLessThanOrEqual(1);
  }
});

// AU-F31 (#1264) on the record pages: with Manual Event Confirmation on, a completed deadline and
// a completed payroll run each get Confirm Filing, once per occurrence. It never changes the
// record. The pages are reached in the app, so the mock keeps the setting.
test('Confirm Filing on a completed deadline and a completed payroll run', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/logs`);
  await page.getByRole('button', { name: 'View Automation Settings' }).click();
  await page.getByLabel('Manual Event Confirmation').check();
  await page.getByRole('button', { name: 'Save Settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();

  await page.getByRole('link', { name: 'Compliance & Deadlines', exact: true }).click();
  await page
    .getByRole('tablist', { name: 'Compliance views' })
    .getByRole('tab', { name: 'Completed' })
    .click();
  await page
    .getByTestId('deadline-table')
    .getByRole('link', { name: 'Q2 Estimated Tax Payment' })
    .click();
  await expect(page.getByTestId('deadline-title')).toHaveText('Q2 Estimated Tax Payment');
  await page.getByTestId('confirm-filing').click();
  const dialog = page.getByTestId('confirm-filing-dialog');
  await expect(dialog).toContainText('never files, submits, charges or pays');
  await dialog.getByLabel('Reference').fill('IRS-ACK-2207');
  await page.screenshot({ path: test.info().outputPath('confirm-deadline.png') });
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByTestId('filing-confirmed')).toContainText('IRS-ACK-2207');
  await expect(page.getByTestId('confirm-filing')).toHaveCount(0);
  // The deadline itself is unchanged.
  await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible();

  await page.getByRole('link', { name: 'Payroll', exact: true }).click();
  await page.getByRole('link', { name: 'Green Leaf Café LLC' }).first().click();
  await page.getByRole('tab', { name: 'Payroll Runs', exact: true }).click();
  await page
    .getByRole('row')
    .filter({ hasText: 'Completed' })
    .first()
    .getByRole('link')
    .first()
    .click();
  await expect(page.getByTestId('run-title')).toBeVisible();
  await page.getByTestId('confirm-filing').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByTestId('filing-confirmed')).toContainText('Filing confirmed');
  await page.screenshot({ path: test.info().outputPath('confirm-run.png') });
});
