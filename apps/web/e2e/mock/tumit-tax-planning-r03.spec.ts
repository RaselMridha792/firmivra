import { type Page, expect, test } from '@playwright/test';

// Tax Planning Review 3 R03 in mock mode (an Owner): the plan editor names its steps with their
// progress, says when the plan was saved, resumes where it was left, and has one next action
// with its owner and links to the exact unfinished fields. Save Draft, Discard and Keep Editing
// stay, and a save that failed never reads as an unfinished item. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/tax-planning`;
const year = 2026;
const STEPS = [
  'Client & Plan Details',
  'Financial Overview',
  'Goals & Strategies',
  'Implementation Plan',
  'Review & Save',
];

const stepper = (page: Page) => page.getByTestId('stepper');
const stepLink = (page: Page, name: string) => stepper(page).getByRole('link', { name });
const saveState = (page: Page) => page.getByTestId('save-state');
const fields = (page: Page) => page.getByTestId('workflow-fields');
/** Turns the mock's failing save on or off for this tab. */
const failSaves = (page: Page, on: boolean) =>
  page.evaluate(
    (v) => sessionStorage.setItem('firmivra-mock:tax-plan-save-fail', v),
    on ? 'on' : 'off',
  );

/** The seeded In Progress plan, from Reports. */
async function openSeeded(page: Page) {
  await page.goto(`${base}/reports`);
  await page
    .getByTestId('tp-reports')
    .getByRole('link', { name: /^\d{4} Tax Plan$/ })
    .click();
  await expect(page.getByTestId('plan-editor')).toBeVisible();
}

// A fixed day: the mock's records are dated back from today, so early in a year or a month "This
// Year" and "This Month" would leave them out.
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date('2026-12-15T12:00:00-05:00')));

test('R03: named steps with progress, the saved time, and one next action linking to the exact fields', async ({
  page,
}) => {
  await page.goto(`${base}/plans/new`);
  // Before the first save: five named steps, none started, nothing saved.
  const steps = stepper(page).locator('[data-state]');
  await expect(steps).toHaveCount(5);
  for (const [i, name] of STEPS.entries()) await expect(steps.nth(i)).toContainText(name);
  await expect(steps.first()).toContainText('Not started');
  await expect(page.getByTestId('progress-count')).toHaveText('0 of 5 steps complete');
  await expect(saveState(page)).toHaveText('Not saved yet');
  await expect(page.getByTestId('step-position')).toContainText('Step 1 of 5');

  await page
    .getByTestId('step-client')
    .getByLabel('Client')
    .selectOption({ label: 'Marcus Johnson' });
  await page.getByLabel('Plan Name').fill('Fake R03 plan');
  await expect(saveState(page)).toHaveAttribute('data-state', 'UNSAVED');
  await expect(saveState(page)).toContainText('Unsaved changes');
  await page.getByRole('button', { name: 'Save as Draft' }).first().click();
  await page.waitForURL(/\/plans\/[0-9a-f-]+\/edit$/, { timeout: 60_000 });

  // Saved, with when; the first step is still unfinished and says so.
  await expect(saveState(page)).toHaveAttribute('data-state', 'SAVED');
  await expect(saveState(page)).toHaveText(new RegExp(`^Saved \\w{3} \\d{1,2}, ${year}, `));
  await expect(stepLink(page, STEPS[0]!)).toHaveAttribute('data-state', 'INCOMPLETE');
  await expect(stepLink(page, STEPS[0]!)).toContainText('Incomplete');
  await expect(page.getByTestId('step-position')).toContainText('left');

  // One next action, its owner, and the exact fields of the first unfinished step.
  await expect(page.getByTestId('workflow-next')).toHaveCount(1);
  await expect(page.getByTestId('workflow-next')).not.toBeEmpty();
  await expect(page.getByTestId('workflow-owner')).not.toBeEmpty();
  await expect(fields(page)).toContainText('Step 1, Client & Plan Details:');
  const filing = page.getByRole('combobox', { name: 'Filing Status *' });
  await fields(page).getByRole('link', { name: 'Filing Status' }).click();
  await expect(filing).toBeFocused();

  // From another step the link opens the step at that field, which says what it needs.
  await stepLink(page, STEPS[4]!).click();
  await expect(page.getByTestId('step-review')).toBeVisible();
  await fields(page).getByRole('link', { name: 'Planning Goals' }).click();
  await expect(page).toHaveURL(/\/edit#plan-goals$/);
  await expect(page.getByTestId('step-goals-box')).toBeFocused();
  await expect(page.getByText('Choose at least one planning goal')).toBeVisible();

  // Finish the step: it turns Complete, the progress moves, and the next action moves on.
  await filing.selectOption({ index: 1 });
  await page.getByRole('combobox', { name: 'Entity Type *' }).selectOption({ index: 1 });
  await page.getByTestId('step-goals-box').getByLabel('Reduce taxable income').check();
  await page.getByRole('combobox', { name: 'Assigned To *' }).selectOption({ index: 1 });
  await page.getByLabel('Target Completion Date *').fill(`${year}-12-15`);
  await page.getByRole('button', { name: 'Save as Draft' }).first().click();
  await expect(page.getByText('Plan saved.')).toBeVisible();
  await expect(stepLink(page, STEPS[0]!)).toHaveAttribute('data-state', 'COMPLETE');
  await expect(stepLink(page, STEPS[0]!)).toContainText('Complete');
  await expect(page.getByTestId('progress-count')).toHaveText('1 of 5 steps complete');
  await expect(page.getByRole('progressbar', { name: 'Plan steps complete' })).toHaveAttribute(
    'aria-valuenow',
    '20',
  );
  await expect(fields(page)).toContainText('Step 2, Financial Overview:');
  await fields(page).getByRole('link', { name: 'At least one figure' }).click();
  await expect(page).toHaveURL(/\/edit\/financials#plan-figures$/);
  await expect(page.getByTestId('step-financial')).toBeFocused();
});

test('R03: the plan resumes at the step and field it was left on, after a reload too', async ({
  page,
}) => {
  await openSeeded(page);
  await stepLink(page, STEPS[2]!).click();
  await expect(page.getByTestId('step-strategies')).toBeVisible();
  await page.getByRole('button', { name: 'Add Strategy' }).focus();
  // On the step that was left there is nothing to resume.
  await expect(page.getByTestId('resume')).toHaveCount(0);

  // A reload keeps the step; opening the plan again from the list offers the way back.
  await page.reload();
  await expect(page.getByTestId('step-strategies')).toBeVisible();
  await expect(stepLink(page, STEPS[2]!)).toHaveAttribute('aria-current', 'step');
  await openSeeded(page);
  await expect(page.getByTestId('step-client')).toBeVisible();
  await expect(page.getByTestId('resume')).toContainText(
    'You left off at step 3, Goals & Strategies',
  );
  await page.getByTestId('resume-link').click();
  await expect(page).toHaveURL(/\/edit\/goals#plan-add-strategy$/);
  await expect(page.getByRole('button', { name: 'Add Strategy' })).toBeFocused();
  await expect(page.getByTestId('resume')).toHaveCount(0);
});

test('R03: a failed save is told apart from an unfinished item; Save Draft, Discard and Keep Editing stay', async ({
  page,
}) => {
  await openSeeded(page);
  await stepLink(page, STEPS[1]!).click();
  const wages = page.getByLabel(`Wages & Salary ${year}`);
  await expect(wages).toBeVisible();
  // An unfinished step is marked Incomplete; nothing has failed.
  const unfinished = stepLink(page, STEPS[3]!);
  await expect(unfinished).toHaveAttribute('data-state', 'INCOMPLETE');
  await expect(page.getByTestId('save-failed')).toHaveCount(0);
  await expect(saveState(page)).toHaveAttribute('data-state', 'SAVED');

  // The save does not go through: its own notice, the changes kept, the steps as they were.
  await wages.fill('95000');
  await expect(saveState(page)).toContainText('Unsaved changes · last saved');
  await failSaves(page, true);
  await page.getByRole('button', { name: 'Save as Draft' }).click();
  const failed = page.getByTestId('save-failed');
  await expect(failed).toContainText('Not saved.');
  await expect(failed).toContainText('Your changes are still on this page.');
  await expect(saveState(page)).toHaveAttribute('data-state', 'FAILED');
  await expect(saveState(page)).toContainText('Not saved');
  await expect(wages).toHaveValue('95000');
  await expect(unfinished).toHaveAttribute('data-state', 'INCOMPLETE');
  await expect(unfinished).not.toContainText('Not saved');

  // Leaving asks: Save Draft that fails says so and stays; Keep Editing goes back to the step.
  await page.getByTestId('plan-cancel').click();
  await expect(page.getByTestId('leave-prompt')).toBeVisible();
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(page.getByTestId('leave-save-failed')).toContainText('Not saved.');
  await page.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(page.getByTestId('leave-prompt')).toHaveCount(0);
  await expect(page).toHaveURL(/\/edit\/financials$/);
  await expect(wages).toHaveValue('95000');

  // Try Again once saving works: saved, and the notice goes.
  await failSaves(page, false);
  await page.getByTestId('save-retry').click();
  await expect(page.getByText('Figures saved.')).toBeVisible();
  await expect(failed).toHaveCount(0);
  await expect(saveState(page)).toHaveAttribute('data-state', 'SAVED');
  await expect(wages).toHaveValue(/95/);

  // Discard leaves without the change; Save Draft keeps it and then leaves.
  await expect(page.getByRole('button', { name: 'Save as Draft' })).toBeEnabled();
  await wages.fill('12345');
  await page.getByTestId('plan-cancel').click();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page).toHaveURL(base);
});

test('R03: the progress and the steps fit a 390 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSeeded(page);
  await expect(page.getByTestId('plan-progress')).toBeVisible();
  await expect(stepper(page).locator('[data-state]')).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
