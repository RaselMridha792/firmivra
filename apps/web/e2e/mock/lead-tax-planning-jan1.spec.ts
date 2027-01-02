// Tax Planning fixes of the January 1 check, in mock mode as the Owner: a plan with a booked client
// discussion and Template History open with their dates; internal notes typed on a new plan are kept;
// a press is not lost to the "You left off" bar; quick changes of one person are all saved; a plan
// file's new version, strategy and preview; a role without Tax Planning. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const year = new Date().getUTCFullYear();

test.describe.configure({ timeout: 240_000 });

const set = (page: Page, key: string, value: string) =>
  page.addInitScript(([k, v]) => sessionStorage.setItem(k!, v!), [key, value]);
/** The first client's current plan, at its first step. Answers the plan's id. */
async function openPlan(page: Page) {
  await page.goto(app('/tax-planning/clients'));
  await page.getByTestId('tp-clients').getByLabel('Search clients').fill('Mitchell');
  await page.getByRole('link', { name: `${year} Tax Plan` }).click({ timeout: 60_000 });
  await expect(page.getByTestId('plan-workflow')).toBeVisible({ timeout: 60_000 });
  return /\/plans\/([0-9a-f-]{36})/.exec(page.url())![1]!;
}
async function step(page: Page, name: string, part: string) {
  await page.getByTestId('stepper').getByRole('link', { name }).click();
  await expect(page.getByTestId(part)).toBeVisible({ timeout: 60_000 });
}
const goals = (page: Page) => step(page, 'Goals & Strategies', 'step-strategies');
const implementation = (page: Page) => step(page, 'Implementation Plan', 'step-docs');

test('a plan with a booked client discussion opens, with its time in its own zone', async ({
  page,
}) => {
  await set(page, 'firmivra-mock:tax-plan-linked', 'on');
  await openPlan(page);
  await implementation(page);
  await expect(page.getByTestId('plan-discussions').getByRole('listitem')).toContainText(
    'Nov 15, 2026, 2:50 PM CST',
  );
});

test('Template History opens with a row, its time in the firm’s zone', async ({ page }) => {
  await page.goto(app('/intake-forms/templates/history'));
  const row = page
    .getByTestId('template-history')
    .getByRole('row')
    .filter({ hasText: 'Personal Tax Intake Form' });
  await expect(row).toHaveCount(1, { timeout: 60_000 });
  await expect(row).toContainText(/[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M E[SD]T/);
});

test('internal notes typed on a new plan are kept when it is saved by leaving', async ({
  page,
}) => {
  await page.goto(app('/tax-planning/plans/new'));
  await page
    .getByTestId('step-client')
    .getByLabel('Client')
    .selectOption({ label: 'Marcus Johnson' });
  await page.getByLabel('Plan Name').fill('Fake notes plan');
  await page.getByLabel('Internal notes (staff only)').fill('Call the bookkeeper first (fake).');
  await page.getByTestId('plan-cancel').click();
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(page).toHaveURL(/\/tax-planning$/, { timeout: 60_000 });
  // The mock keeps the plan while the app moves between its own pages.
  await page
    .getByRole('tablist', { name: 'Tax planning views' })
    .getByRole('tab', { name: 'Clients' })
    .click();
  await page.getByTestId('tp-clients').getByLabel('Search clients').fill('Fake notes plan');
  await page.getByRole('link', { name: 'Fake notes plan' }).first().click({ timeout: 60_000 });
  await expect(page.getByTestId('step-client')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel('Internal notes (staff only)')).toHaveValue(
    'Call the bookkeeper first (fake).',
  );
});

test('the first press of Add Strategy works while the "You left off" bar shows', async ({
  page,
}) => {
  const plan = await openPlan(page);
  // Step 1 is where the work was left.
  await page.getByLabel('Plan Name').focus();
  await page.goto(app(`/tax-planning/plans/${plan}/edit/goals`));
  await expect(page.getByTestId('resume')).toContainText('You left off at step 1', {
    timeout: 60_000,
  });
  const add = page.getByRole('button', { name: 'Add Strategy' });
  await expect(add).toBeEnabled();
  // The mouse presses a place on the screen, so the button must be on it.
  await add.scrollIntoViewIfNeeded();
  const before = (await add.boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await expect(add).toBeFocused();
  expect((await add.boundingBox())!.y).toBe(before.y);
  await page.mouse.up();
  await expect(page.getByTestId('add-strategy')).toBeVisible();
  await expect(page.getByTestId('resume')).toBeVisible();
});

test('quick changes to the strategies are all saved, in order', async ({ page }) => {
  await openPlan(page);
  await goals(page);
  await page.getByRole('button', { name: 'Add Strategy' }).click();
  const adding = page.getByRole('dialog');
  await adding.getByLabel('From').selectOption('CUSTOM');
  await adding.getByLabel('Name').fill('Fake third strategy');
  await adding.getByRole('button', { name: 'Add Strategy' }).click();
  const rows = page.getByTestId('plan-strategy');
  await expect(rows).toHaveCount(3);

  // A priority and an untick, one right after the other.
  const first = rows.first();
  const name = (await first.getByRole('checkbox').getAttribute('aria-label'))!.slice(8);
  const row = rows.filter({ hasText: name });
  const priority = page.getByLabel(`Priority of ${name}`);
  await expect(priority).toBeEnabled();
  await priority.selectOption('LOW');
  await row.getByRole('checkbox').click();
  await expect(row.getByRole('checkbox')).not.toBeChecked();
  await expect(priority).toHaveValue('LOW');

  // Two quick presses move it two places.
  const down = page.getByRole('button', { name: `Move ${name} down` });
  await down.click();
  await down.click();
  await expect(rows.nth(2)).toContainText(name);

  // An override typed while another change is being saved stays open and is saved after it.
  const second = rows.first();
  await second.getByRole('combobox').selectOption('LOW');
  await second.getByRole('button', { name: 'Override estimate' }).click();
  const override = page.getByTestId('override-dialog');
  await override.getByLabel('Estimated savings ($)').fill('4321');
  await expect(second.getByRole('combobox', { includeHidden: true })).toHaveValue('LOW');
  await override.getByLabel('Reason').fill('The client confirmed it (fake)');
  await expect(override.getByLabel('Estimated savings ($)')).toHaveValue('4321');
  await page.getByRole('dialog').getByRole('button', { name: 'Save Override' }).click();
  await expect(second).toContainText('$4,321');
  await expect(page.getByTestId('save-failed')).toHaveCount(0);
});

test('a change somebody else saved still refuses the ones waiting', async ({ page }) => {
  await openPlan(page);
  await goals(page);
  const row = page.getByTestId('plan-strategy').first();
  const was = await row.getByRole('combobox').inputValue();
  await page.evaluate(() => sessionStorage.setItem('firmivra-mock:tax-plan-other-save', 'on'));
  await row.getByRole('combobox').selectOption(was === 'LOW' ? 'HIGH' : 'LOW');
  await row.getByRole('checkbox').click();
  await expect(page.getByTestId('save-failed')).toContainText('Someone saved this after');
  await page.waitForTimeout(1_000);
  await expect(row.getByRole('combobox')).toHaveValue(was);
  await expect(row.getByRole('checkbox')).toBeChecked();
  await expect(page.getByTestId('save-failed')).toBeVisible();
});

test('step 4 keeps what is typed while another change is saved', async ({ page }) => {
  await openPlan(page);
  await implementation(page);
  const row = page.getByTestId('impl-row').first();
  await row.getByRole('combobox').selectOption('ACCEPTED');
  const assumptions = row.getByLabel('Assumptions');
  await assumptions.fill('Typed while the status was saved (fake)');
  await expect(row.getByRole('combobox')).toHaveValue('ACCEPTED');
  await expect(page.getByText('Status saved.')).toBeVisible();
  await expect(assumptions).toHaveValue('Typed while the status was saved (fake)');
  await assumptions.blur();
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  await expect(assumptions).toHaveValue('Typed while the status was saved (fake)');
  await expect(page.getByTestId('save-failed')).toHaveCount(0);
});

test('a plan file: its preview, a new version, and one press to use it on the plan', async ({
  page,
}) => {
  await set(page, 'firmivra-mock:tax-plan-linked', 'on');
  await openPlan(page);
  await implementation(page);
  const docs = page.getByTestId('step-docs');
  const row = docs.getByTestId('plan-doc-row');
  await row.getByRole('checkbox').click();
  await expect(row).toContainText('Shared with client');

  // The file's name opens its page, which offers a new version.
  await row.getByRole('link', { name: 'Client_Document.pdf' }).click();
  const versions = page.getByTestId('document-versions');
  await versions.getByRole('button', { name: 'Upload new version' }).click({ timeout: 60_000 });
  const upload = page.getByRole('dialog');
  await expect(upload.getByTestId('new-version-visibility')).toContainText(
    'The client sees this file, so they will see the new version',
  );
  await expect(upload.getByRole('button', { name: 'Upload' })).toBeDisabled();
  await upload.getByLabel('New file').setInputFiles({
    name: 'Client_Document_v2.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 fake'),
  });
  await upload.getByRole('button', { name: 'Upload' }).click();
  await expect(page.getByTestId('document-file')).toContainText('Client_Document_v2.pdf', {
    timeout: 30_000,
  });
  await expect(versions.getByRole('listitem')).toHaveCount(2);
  await expect(versions.getByRole('listitem').first()).toContainText('v2');

  // Back on the plan: the old file is marked, and no longer counts as shared.
  await page.getByTestId('back-to-origin').click();
  await expect(row).toContainText('Replaced by version 2', { timeout: 60_000 });
  await expect(row.getByTestId('plan-doc-replaced')).toContainText('only when you share it');
  await expect(row.getByRole('checkbox')).toHaveCount(0);
  const picker = docs.getByLabel('Client document');
  await expect(picker.locator('option')).toHaveText([
    'Choose a document…',
    'Client_Document_v2.pdf',
  ]);
  await row.getByRole('button', { name: 'Use Version 2' }).click();
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Client_Document_v2.pdf');
  await expect(row).toContainText('Internal only');
  await expect(row.getByRole('checkbox')).not.toBeChecked();

  // A file can be for one strategy of the plan.
  await row.getByRole('button', { name: 'Remove Client_Document_v2.pdf' }).click();
  await expect(docs).toContainText('No documents attached.');
  await picker.selectOption({ label: 'Client_Document_v2.pdf' });
  const strategy = docs.getByLabel('For strategy (optional)');
  await strategy.selectOption({ index: 1 });
  const name = await strategy.locator('option').nth(1).textContent();
  await docs.getByRole('button', { name: 'Attach' }).click();
  await expect(row.getByTestId('plan-doc-strategy')).toHaveText(`For ${name}`);
  await expect(picker).toHaveValue('');
});

test('a file the client uploaded has no Upload new version', async ({ page }) => {
  await page.goto(app('/documents/0199b6a5-0000-7000-8000-000000000001'));
  await expect(page.getByTestId('document-versions')).toContainText('v1', { timeout: 60_000 });
  await expect(page.getByTestId('document-visibility')).toContainText('The client uploaded');
  await expect(page.getByRole('button', { name: 'Upload new version' })).toHaveCount(0);
});

test('a role without Tax Planning gets the no-access page and no menu item', async ({ page }) => {
  await set(page, 'fv-mock-no-view', 'TAX_PLANNING');
  const menu = page.getByRole('navigation', { name: 'Main' });
  for (const path of ['/tax-planning', '/tax-planning/opportunities', '/tax-planning/plans/new']) {
    await page.goto(app(path));
    await expect(page.getByTestId('page-forbidden')).toContainText(
      "You don't have permission to see this.",
      { timeout: 60_000 },
    );
    await expect(page.getByRole('link', { name: 'Create Planning Plan' })).toHaveCount(0);
  }
  await expect(menu.getByRole('link', { name: 'Tasks' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Tax Planning & Strategy' })).toHaveCount(0);
});

test('Staff keep Tax Planning in the menu', async ({ page }) => {
  await set(page, 'fv-mock-role', 'STAFF');
  await page.goto(app('/tax-planning'));
  await expect(page.getByTestId('tp-kpis')).toBeVisible({ timeout: 60_000 });
  const menu = page.getByRole('navigation', { name: 'Main' });
  await expect(menu.getByRole('link', { name: 'Audit log' })).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'Tax Planning & Strategy' })).toBeVisible();
});
