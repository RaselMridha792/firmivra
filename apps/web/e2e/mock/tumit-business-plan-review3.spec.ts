import { expect, type Page, test } from '@playwright/test';

// Business Advisory Review 3, the plan rows (mock mode, as an Owner and as the client): BP-02 and
// BP-03 (Regular and Comprehensive with its sections), BP-04 (one step guide), BP-06 (Website &
// Branding), BP-07 (registration), BP-09 (one next step, items that open their field), BP-01 and
// BP-10 (the list), BP-14 (the client's view before the send) and BA-13 (the client asks for
// changes). Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/business-advisory`;
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const PLAN = '0199c0f1-a400-7000-8000-000000000002';

const shoot = async (page: Page, name: string) => {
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

test('BP-02, BP-03, BP-07: a Comprehensive plan has its sections and the registration', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/plans/${PLAN}/edit`);
  const type = page.getByLabel('Plan Type');
  await expect(type).toHaveValue('REGULAR', { timeout: 60_000 });
  await expect(page.getByTestId('plan-sections')).toHaveCount(0);
  await type.selectOption({ label: 'Comprehensive' });
  const sections = page.getByTestId('plan-sections');
  await expect(sections.getByTestId('plan-section')).toHaveCount(2);
  await sections.getByLabel('Company & Ownership').fill('A two-owner LLC (fake).');

  const registration = page.getByTestId('step-registration');
  await expect(page.getByTestId('registration-steps')).toHaveCount(0);
  await registration.getByLabel(/Registration status/).selectOption('IN_PROGRESS');
  await registration.getByLabel(/State or place/).fill('Georgia');
  await registration.getByLabel('Add a registration step').fill('File the articles');
  await registration.getByRole('button', { name: 'Add Step' }).click();
  await expect(registration.getByRole('checkbox', { name: 'File the articles' })).toBeVisible();
  await registration.scrollIntoViewIfNeeded();
  await shoot(page, 'bp-registration');
  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(page.getByRole('button', { name: 'Save as Draft' })).toBeEnabled();

  // BP-04: the guide moves between the steps; no second list of them.
  await expect(page.getByTestId('whats-next')).toHaveCount(0);
  await page.getByRole('button', { name: 'Go to step 5 of 5: Review & Save' }).click();
  const outline = page.getByTestId('plan-outline').getByRole('listitem');
  await expect(outline).toHaveCount(11, { timeout: 60_000 });
  await expect(outline.first()).toContainText('1. Executive Summary');
  await expect(page.getByTestId('still-needed')).toContainText('Write “Risks” (stage 2)');
  await page.getByRole('button', { name: 'Move Executive Summary down' }).click();
  await expect(outline.nth(1)).toContainText('2. Executive Summary');
  await expect(outline.first()).toContainText('Company & Ownership');
  await shoot(page, 'bp-review-comprehensive');

  // BP-09: an item opens its own field.
  await page
    .getByTestId('readiness-list')
    .getByRole('link', { name: /^Risks/ })
    .click();
  await expect(page).toHaveURL(/\/edit\/assessment#section-risks$/);
  await expect(page.getByLabel('Risks')).toBeVisible({ timeout: 60_000 });
});

test('BP-06: Website & Branding is a tab of Goals & Strategy, saved with it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/plans/${PLAN}/edit/goals`);
  await page.getByRole('tab', { name: 'Website & Branding' }).click({ timeout: 60_000 });
  const tab = page.getByTestId('step-website');
  await tab.getByLabel('Brand identity').fill('Calm, local, friendly (fake).');
  await tab.getByLabel('Website status').selectOption('PLANNED');
  await tab.getByLabel('Website objectives').fill('Online booking (fake).');
  await shoot(page, 'bp-website');
  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(page.getByRole('button', { name: 'Save as Draft' })).toBeEnabled();
  await page.getByRole('button', { name: 'Go to step 5 of 5: Review & Save' }).click();
  await expect(page.getByRole('region', { name: 'Goals & Strategy summary' })).toContainText(
    'Planned',
    { timeout: 60_000 },
  );
});

test('BP-02, BP-07, BP-13: words outlive a change of type, a step says when it was saved, and leaving asks', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/plans/${PLAN}/edit`);
  const type = page.getByLabel('Plan Type');
  const saved = page.getByTestId('plan-saved-state');
  await expect(saved).toContainText('Last saved', { timeout: 60_000 });
  await type.selectOption({ label: 'Comprehensive' });
  const words = page.getByTestId('plan-sections').getByLabel('Company & Ownership');
  await words.fill('A two-owner LLC (fake).');
  await expect(saved).toContainText('Not saved yet.');
  await type.selectOption({ label: 'Regular' });
  await expect(page.getByTestId('plan-sections')).toHaveCount(0);
  const registration = page.getByTestId('step-registration');
  await registration.getByLabel(/Registration status/).selectOption({ label: 'Not sure yet' });
  await expect(registration.getByLabel('Add a registration step')).toBeVisible();
  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(saved).toHaveText(/^Last saved/);
  await type.selectOption({ label: 'Comprehensive' });
  await expect(words).toHaveValue('A two-owner LLC (fake).');

  // A link of the side menu asks first; Stay keeps the edit.
  await page.getByRole('link', { name: 'Leads', exact: true }).click();
  const ask = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Stay on this page' }).click();
  await expect(words).toHaveValue('A two-owner LLC (fake).');
});

test('BP-06: the website part can stay with staff, with their own notes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/plans/${PLAN}/edit/goals`);
  await page.getByRole('tab', { name: 'Website & Branding' }).click({ timeout: 60_000 });
  const tab = page.getByTestId('step-website');
  const include = tab.getByRole('checkbox', { name: "Include in the client's plan" });
  await expect(include).toBeChecked();
  await include.uncheck();
  await expect(tab).toContainText('Kept for your team');
  await tab.getByLabel(/^Staff notes/).fill('Ask about the logo (fake).');
  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(page.getByTestId('plan-saved-state')).toHaveText(/^Last saved/);
  await tab.getByRole('link', { name: 'Action Plan, step 4' }).click();
  await expect(page).toHaveURL(/\/edit\/action-plan$/, { timeout: 60_000 });
});

test('BP-01, BP-10, BP-14: from the list, a revision is previewed, explained and sent', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/plans`);
  const list = page.getByTestId('ba-plans');
  await expect(list.getByRole('link', { name: 'Create Business Plan' })).toBeVisible({
    timeout: 60_000,
  });
  const row = (name: string) => list.getByRole('row').filter({ hasText: name });
  await expect(row('Startup Launch Plan').getByTestId('plan-next')).toHaveText(
    'Continue step 2 of 5',
  );
  await expect(row('Fleet Expansion Plan').getByTestId('plan-next')).toHaveText('Finalize Plan');
  await expect(row('Operations Efficiency Plan').getByTestId('plan-next')).toContainText(
    'Download PDF',
  );
  await shoot(page, 'bp-list');

  // A revision of it, submitted and sent from Review & Save.
  const revise = async () => {
    await list.getByRole('button', { name: 'Actions for Operations Efficiency Plan' }).click();
    await page.getByRole('menuitem', { name: 'Modify Plan' }).click();
    await page.getByTestId('confirm-action').click();
    await page
      .getByRole('button', { name: 'Go to step 5 of 5: Review & Save' })
      .click({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Submit for Staff Review' }).click({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Send for Client Approval' }).click();
  };
  const backToList = async () => {
    await page.getByRole('button', { name: 'Back to Business Advisory & Development' }).click();
    await page.getByRole('link', { name: 'Business Plans' }).first().click({ timeout: 60_000 });
    await expect(row('Operations Efficiency Plan')).toBeVisible({ timeout: 60_000 });
  };
  await revise();
  const dialog = page.getByTestId('request-approval');
  await expect(dialog.getByTestId('client-view-preview')).toContainText('Your plan');
  await shoot(page, 'bp-approval-preview');
  await page.getByTestId('send-for-approval').click();
  await expect(page.getByText(/sent to Alicia Park for approval/)).toBeVisible();
  await backToList();
  // BP-10: the version that is with the client, apart from the finalized one.
  const versions = row('Operations Efficiency Plan').getByTestId('plan-version-list');
  await expect(versions).toContainText('Pending client approval');
  await expect(row('Operations Efficiency Plan').getByTestId('plan-next')).toHaveText(
    'Waiting for the client to approve',
  );

  // Withdrawn and sent again: the client has seen it, so it says what changed.
  await revise();
  await page.getByTestId('send-for-approval').click();
  await expect(dialog.getByText('Say what changed in this revision.')).toBeVisible();
  await dialog.getByLabel(/What changed since version/).fill('A smaller first step (fake).');
  await expect(dialog.getByTestId('plan-revision-summary')).toHaveText(
    'A smaller first step (fake).',
  );
  await shoot(page, 'bp-revision-summary');
  await page.getByTestId('send-for-approval').click();
  await expect(page.getByText(/sent to Alicia Park for approval/)).toBeVisible();
});

test('BA-13: the client asks for changes to the version they read', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/services/advisory/plans/0199d600-0000-7000-8000-000000000004'));
  await page.getByRole('button', { name: 'Request Changes' }).click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog', { name: 'Request Changes' });
  await dialog.getByRole('button', { name: 'Send Request' }).click();
  await expect(dialog.getByText('Say what should change.')).toBeVisible();
  await dialog.getByLabel('What should change? *').fill('Start with one shop, please (fake).');
  await shoot(page, 'ba13-request');
  await dialog.getByRole('button', { name: 'Send Request' }).click();
  await expect(page.getByTestId('plan-notice')).toContainText('Your request on version 1 was sent');
  await expect(page.getByTestId('plan-change-request')).toContainText('Start with one shop');
  await expect(page.getByRole('button', { name: 'Approve Plan' })).toHaveCount(0);
  await expect(page.getByTestId('advisory-plan-header')).toContainText('You asked for changes');
  await shoot(page, 'ba13-asked');
});
