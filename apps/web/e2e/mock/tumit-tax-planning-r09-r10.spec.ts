import { type Locator, type Page, expect, test } from '@playwright/test';

// Tax Planning Review 3 R09 and R10 in mock mode (an Owner). R09: a closed plan's fields are
// disabled in every step, the custom financial items too, until Reopen with its reason. R10: a
// plan whose status and record disagree says so in the list and in the plan, and offers only the
// step that puts it right.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/tax-planning`;

/** The controls of a step that still take input. */
const open = (box: Locator) =>
  box.locator('input:enabled, select:enabled, textarea:enabled, button:enabled');

async function openPlan(page: Page, name: RegExp) {
  await page.goto(`${base}/reports`);
  await page.getByTestId('tp-reports').getByRole('link', { name }).click();
  await expect(page.getByTestId('plan-editor')).toBeVisible();
}
const step = async (page: Page, name: string) => {
  await page.getByTestId('stepper').getByRole('link', { name }).click();
};
/** The older records the mock seeds for this tab only. */
const withOlderRecords = (page: Page) =>
  page.addInitScript(() => sessionStorage.setItem('firmivra-mock:tax-plan-older', 'on'));

test('R09: a closed plan is locked in every step, custom figures too, until Reopen', async ({
  page,
}) => {
  await openPlan(page, /^\d{4} Tax Plan$/);

  // A custom financial item, saved while the plan is open.
  await step(page, 'Financial Overview');
  const figures = page.getByTestId('step-financial');
  await figures.getByLabel('Additional item').fill('Home office costs');
  await figures.getByRole('button', { name: 'Add Item' }).click();
  const custom = figures.getByTestId('figure-custom_home_office_costs');
  await custom.getByRole('textbox').nth(1).fill('1200');
  await custom.getByRole('combobox').selectOption('Client estimate');
  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(page.getByText('Figures saved.')).toBeVisible();
  // The saved plan is loaded again (its new etag) before the next change.
  await expect(page.getByRole('button', { name: 'Save as Draft' })).toBeEnabled();

  // Close it.
  await page.getByTestId('workflow-actions').getByRole('button', { name: 'Close Plan' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close Plan' }).click();
  await expect(page.getByText('Plan closed.')).toBeVisible();
  await expect(page.getByTestId('plan-closed')).toContainText('closed and read-only');
  await expect(page.getByTestId('workflow-actions').getByRole('button')).toHaveText([
    'Reopen Plan',
    'Duplicate Plan',
  ]);

  // Financial Overview: every figure is disabled, the custom one too; nothing to add or save.
  await expect(page.getByTestId('figures-locked')).toContainText(
    'read-only while the plan is closed',
  );
  await expect(custom.getByRole('textbox').nth(1)).toHaveValue('1200');
  await expect(custom.getByRole('textbox').nth(1)).toBeDisabled();
  await expect(custom.getByRole('combobox')).toBeDisabled();
  await expect(open(figures)).toHaveCount(0);
  await expect(page.getByTestId('add-figure')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save as Draft' })).toBeDisabled();

  // Client & Plan Details.
  await step(page, 'Client & Plan Details');
  await expect(page.getByTestId('step-client')).toBeVisible();
  await expect(page.getByLabel('Plan Name *')).toBeDisabled();
  for (const id of ['step-client', 'step-goals-box', 'step-assign'])
    await expect(open(page.getByTestId(id))).toHaveCount(0);
  await expect(page.getByLabel('Internal notes (staff only)')).toBeDisabled();

  // Goals & Strategies and Implementation.
  await step(page, 'Goals & Strategies');
  await expect(page.getByTestId('plan-strategy').first()).toBeVisible();
  await expect(open(page.getByTestId('step-strategies'))).toHaveCount(0);
  await step(page, 'Implementation');
  await expect(page.getByTestId('step-implementation')).toBeVisible();
  await expect(open(page.getByTestId('step-implementation'))).toHaveCount(0);
  await expect(open(page.getByTestId('step-docs'))).toHaveCount(0);
  await expect(page.getByTestId('schedule-discussion')).toHaveCount(0);

  // Reopen needs its reason; then the plan takes changes again and the history keeps the reason.
  await page.getByTestId('workflow-actions').getByRole('button', { name: 'Reopen Plan' }).click();
  const dialog = page.getByTestId('reason-dialog');
  await expect(
    page.getByRole('dialog').getByRole('button', { name: 'Reopen Plan' }),
  ).toBeDisabled();
  await dialog.getByLabel('Reason *').fill('The client came back');
  await page.getByRole('dialog').getByRole('button', { name: 'Reopen Plan' }).click();
  await expect(page.getByText('Plan reopened.')).toBeVisible();
  await expect(page.getByTestId('plan-closed')).toHaveCount(0);
  await step(page, 'Financial Overview');
  await expect(custom.getByRole('textbox').nth(1)).toBeEnabled();
  await custom.getByRole('textbox').nth(1).fill('1500');
  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(page.getByText('Figures saved.')).toBeVisible();
  await step(page, 'Review & Save');
  await expect(page.getByTestId('step-review')).toContainText('Reopened');
  await expect(page.getByTestId('step-review')).toContainText('Reason: The client came back');
});

test('R10: an Implemented plan with nothing recorded says so and offers only Revise', async ({
  page,
}) => {
  await withOlderRecords(page);
  await page.goto(`${base}/reports`);
  const row = page.getByTestId('tp-reports').getByRole('row', { name: /Older Plan/ });
  await expect(row).toContainText('Implemented');
  await expect(row.getByTestId('status-conflict-flag')).toContainText('Check status');
  // A plan whose record backs its status carries no flag.
  await expect(
    page
      .getByTestId('tp-reports')
      .getByRole('row', { name: /Corporate Plan/ })
      .getByTestId('status-conflict-flag'),
  ).toHaveCount(0);

  await row.getByRole('link', { name: /Older Plan/ }).click();
  await expect(page.getByTestId('status-conflict')).toContainText(
    'This plan shows Implemented, but it has no recorded finalized version, staff sign-off, send to the client or client approval.',
  );
  await expect(page.getByTestId('workflow-next')).toHaveText(
    'Use Revise Plan (with the reason) to take it back to In Progress, then record each step.',
  );
  await expect(page.getByTestId('workflow-actions').getByRole('button')).toHaveText([
    'Revise Plan',
    'Close Plan',
    'Duplicate Plan',
  ]);

  await page.getByTestId('workflow-actions').getByRole('button', { name: 'Revise Plan' }).click();
  await page.getByTestId('reason-dialog').getByLabel('Reason *').fill('Record each step');
  await page.getByRole('dialog').getByRole('button', { name: 'Revise Plan' }).click();
  await expect(page.getByText('Plan back in progress for revision.')).toBeVisible();
  await expect(page.getByTestId('status-conflict')).toHaveCount(0);
  await expect(
    page.getByTestId('workflow-actions').getByRole('button', { name: 'Finalize Plan' }),
  ).toBeVisible();
});

test('R10: a sent plan left In Progress is recorded as Awaiting Client Review', async ({
  page,
}) => {
  await withOlderRecords(page);
  await openPlan(page, /Sent Plan$/);
  await expect(page.getByTestId('status-conflict')).toContainText(
    'Version 2 was sent to the client for review, but this plan still shows In Progress.',
  );
  await expect(page.getByTestId('workflow-next')).toContainText(
    'use Mark as Awaiting Client Review',
  );
  const actions = page.getByTestId('workflow-actions');
  await expect(actions.getByRole('button').first()).toHaveText('Mark as Awaiting Client Review');
  await actions.getByRole('button', { name: 'Mark as Awaiting Client Review' }).click();
  await expect(page.getByText('The plan is Awaiting Client Review.')).toBeVisible();
  await expect(page.getByTestId('status-conflict')).toHaveCount(0);
  await expect(page.getByTestId('workflow-owner')).toHaveText('The client');
  await expect(actions.getByRole('button', { name: 'Record Client Approval' })).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Mark as Awaiting Client Review' })).toHaveCount(
    0,
  );
});

test('R09 at 390 px: the closed plan stays locked and fits the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPlan(page, /^\d{4} Tax Plan$/);
  await page.getByTestId('workflow-actions').getByRole('button', { name: 'Close Plan' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close Plan' }).click();
  await expect(page.getByTestId('plan-closed')).toBeVisible();
  await step(page, 'Financial Overview');
  await expect(page.getByTestId('figures-locked')).toBeVisible();
  await expect(open(page.getByTestId('step-financial'))).toHaveCount(0);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
