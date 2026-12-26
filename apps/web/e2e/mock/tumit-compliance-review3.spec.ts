import { expect, test } from '@playwright/test';

// Compliance & Deadlines Review 3 (firmivra-team #91, part 1) on mock data, as an Owner.
// The seeded "Annual Report" deadline (id ...020) is completed with confirmation CONF-1019.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}`;
const ANNUAL_REPORT = '0199c0f0-2d00-7000-8000-000000000020';

test('R06: a reopened deadline shows the filing record it kept, with its values', async ({
  page,
}) => {
  await page.goto(`${base}/compliance/${ANNUAL_REPORT}`);
  const dates = page.getByTestId('detail-dates');
  await expect(dates).toContainText('Confirmation');
  await expect(dates).toContainText('CONF-1019');
  await page.getByRole('button', { name: 'Reopen' }).click();
  await expect(page.getByText('Deadline reopened.')).toBeVisible();
  await expect(dates).toContainText('Filed on (kept)');
  await expect(dates).toContainText('Confirmation (kept)');
  await expect(dates).toContainText('CONF-1019');
  await expect(page.getByTestId('detail-retained')).toContainText(
    'the filing record from the earlier completion was kept',
  );
  await expect(page.getByTestId('detail-retained')).toContainText('confirmation CONF-1019');
});

const LICENSE = '0199c0f0-2d00-7000-8000-000000000010';
const minusDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

test('R07: one linked task moves, one is kept with its reason, and Retry Failed sends only that one', async ({
  page,
}) => {
  await page.goto(`${base}/compliance/${LICENSE}/edit`);
  const due = page.locator('#df-due');
  await expect(due).not.toHaveValue('');
  const was = await due.inputValue();
  await due.fill(minusDays(was, 10));
  await page.getByLabel('Reason for changing the statutory date *').fill('Fake: city moved it');
  await page.getByTestId('deadline-save').click();
  const prompt = page.getByTestId('linked-tasks-prompt-list');
  await expect(prompt).toContainText('Collect renewal documents');
  await prompt.getByLabel('Update Collect renewal documents').check();
  await prompt.getByLabel('Update File renewal with the city').check();
  await page.getByTestId('task-prompt-update').click();
  const results = page.getByTestId('task-results');
  const moved = results.locator('[data-outcome="UPDATED"]');
  const stuck = results.locator('[data-outcome="FAILED"]');
  await expect(moved).toHaveCount(1);
  await expect(moved).toContainText('Collect renewal documents');
  await expect(moved).toContainText('Due date moved from');
  await expect(stuck).toHaveCount(1);
  await expect(stuck).toContainText('File renewal with the city');
  await expect(stuck).toContainText('is after the new due date');
  await expect(stuck).toContainText('Its due date stays');
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    '1 of 2 chosen tasks could not be updated',
  );
  // Retry Failed sends only the failed task: the moved one keeps its result, nothing is added.
  await page.getByTestId('task-results-retry').click();
  await expect(page.getByTestId('task-results-retry')).toHaveText('Retry Failed');
  await expect(results.locator('li')).toHaveCount(2);
  await expect(moved).toHaveCount(1);
  await expect(stuck).toContainText('is after the new due date');
  await page.getByTestId('task-results-done').click();
  await expect(page).toHaveURL(new RegExp(`/compliance/${LICENSE}$`));
  await expect(page.getByTestId('detail-tasks')).toContainText('Collect renewal documents');
});

test('R07: a task left unchosen is listed as not selected, its date untouched', async ({
  page,
}) => {
  await page.goto(`${base}/compliance/${LICENSE}/edit`);
  const due = page.locator('#df-due');
  await expect(due).not.toHaveValue('');
  await due.fill(minusDays(await due.inputValue(), 1));
  await page.getByLabel('Reason for changing the statutory date *').fill('Fake: one day earlier');
  await page.getByTestId('deadline-save').click();
  await page
    .getByTestId('linked-tasks-prompt-list')
    .getByLabel('Update Collect renewal documents')
    .check();
  await page.getByTestId('task-prompt-update').click();
  const results = page.getByTestId('task-results');
  await expect(results.locator('[data-outcome="UPDATED"]')).toContainText(
    'Collect renewal documents',
  );
  await expect(results.locator('[data-outcome="KEPT"]')).toContainText(
    'Not selected: its due date stays',
  );
  await expect(page.getByTestId('task-results-retry')).toHaveCount(0);
});

test("R08: Generate on a formula entry shows each client's fiscal year-end and due date", async ({
  page,
}) => {
  await page.goto(`${base}/compliance/recurring/new?tab=rules`);
  const rules = page.getByTestId('rules-tab');
  await rules
    .getByRole('button', {
      name: 'Generate suggestions for Partnership and multi-member LLC return',
    })
    .click();
  const results = page.getByTestId('generate-results');
  await expect(results).toContainText("each client's due date from their own fiscal year-end");
  const saved = results.locator('tr[data-basis="FISCAL_YEAR"]');
  await expect(saved).toContainText('Green Leaf Events');
  await expect(saved).toContainText('saved on the client');
  await expect(saved).toContainText('Jun 30');
  await expect(saved).toContainText('Sep 15');
  const unknown = results.locator('tr[data-basis="UNKNOWN"]');
  await expect(unknown).toContainText('Acme Widgets LLC (fake)');
  await expect(unknown).toContainText('unknown: no fiscal year-end saved');
  await expect(unknown).toContainText('calendar-year date, to check');
  await expect(unknown).toContainText('Needs review');
  await expect(results).not.toContainText('Choose a due date');
  const suggested = page.getByRole('region', { name: 'Suggested deadlines' });
  await expect(suggested).toContainText('fiscal year-end Jun 30');
});

test('R09: a rule shows the liability year it needs; a past suggestion keeps its date as Past Due', async ({
  page,
}) => {
  await page.goto(`${base}/compliance/recurring/new?tab=rules`);
  const rules = page.getByTestId('rules-tab');
  await expect(rules).toContainText('Estimated tax: prior-year liability');
  await expect(rules).toContainText(
    /prior-year liability over \$1,000 \(needs the \d{4} liability\)/,
  );
  const suggested = page.getByRole('region', { name: 'Suggested deadlines' });
  const row = suggested.getByRole('row').filter({ hasText: 'Estimated Tax Q3' });
  await expect(row).toContainText('Past Due');
  await expect(row).toContainText(
    /prior-year liability is for \d{4}; this rule needs the \d{4} liability/,
  );
  await expect(row).toContainText('Needs review');
  // A new rule can name the liability year it needs.
  await page.getByRole('button', { name: 'New Rule' }).click();
  const form = page.getByTestId('rule-form');
  await form.getByLabel('Only if prior-year tax liability is over ($)').fill('5000');
  await expect(form.getByLabel('Liability tax year the rule needs')).toBeVisible();
});
