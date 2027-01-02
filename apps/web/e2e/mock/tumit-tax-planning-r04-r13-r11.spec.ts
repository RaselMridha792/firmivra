// Tax Planning Review 3 R04, R13 and R11-R12, in mock mode. R13: a plan's custom goals (any number
// up to 20, each edited in place or removed) instead of the one "Other" goal. R04: staff share a
// plan's files with the client one by one; Review & Save shows the Internal Work apart from the
// Client Plan, exactly what the client is given, with the note written for them; the portal shows
// that note and only the shared files. R11-R12: the method of a manual approval is chosen, never
// assumed. Firm side as an Owner, portal as client Jamie. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const firm = `http://app.localhost:${port}/tax-planning`;
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const year = new Date().getUTCFullYear();

const openPlan = async (page: Page, client: string, plan: string) => {
  await page.goto(`${firm}/clients`);
  await page.getByTestId('tp-clients').getByLabel('Search clients').fill(client);
  await page.getByRole('link', { name: plan }).click();
  // A first visit in dev mode builds the plan page, which can take a while.
  await expect(page.getByTestId('plan-workflow')).toBeVisible({ timeout: 60_000 });
};
// The step's own part of the page, which a first visit in dev mode can take a while to build.
const STEP_PART: Record<string, string> = {
  'Client & Plan Details': 'custom-goals',
  Implementation: 'step-docs',
  'Review & Save': 'step-review',
};
const step = async (page: Page, name: string) => {
  await page.getByTestId('stepper').getByRole('link', { name }).click();
  await expect(page.getByTestId(STEP_PART[name] ?? 'stepper')).toBeVisible({ timeout: 60_000 });
};
const action = (page: Page, name: string) =>
  page.getByTestId('workflow-actions').getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog');
const noSidewaysScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);

test('R13: custom goals are added, edited, removed and kept, and Other is no longer a box', async ({
  page,
}) => {
  await openPlan(page, 'Mitchell', `${year} Tax Plan`);
  await step(page, 'Client & Plan Details');
  const box = page.getByTestId('step-goals-box');
  const goals = box.getByTestId('custom-goals');
  await expect(goals).toBeVisible();
  // The listed goals are ticked as before; "Other (specify)" is replaced by the custom goals.
  await expect(box.getByLabel('Reduce taxable income')).toBeVisible();
  await expect(box.getByLabel('Other (specify)')).toHaveCount(0);
  await expect(goals.getByTestId('custom-goals-count')).toHaveText('0 of 20');
  await expect(goals.getByTestId('custom-goals-empty')).toBeVisible();

  const add = goals.getByLabel('Add a custom goal');
  const addButton = goals.getByTestId('custom-goal-add');
  // Nothing typed: it says so and adds nothing.
  await addButton.click();
  await expect(goals).toContainText('Write the goal first');
  await add.fill('Sell the business in five years');
  await addButton.click();
  await add.fill('Pay for two college funds');
  await add.press('Enter');
  await expect(goals.getByTestId('custom-goal-row')).toHaveCount(2);
  await expect(goals.getByTestId('custom-goals-count')).toHaveText('2 of 20');
  // The same goal again, in other letters, is refused.
  await add.fill('  SELL the business in five years ');
  await addButton.click();
  await expect(goals).toContainText('This goal is already on the plan');
  await expect(goals.getByTestId('custom-goal-row')).toHaveCount(2);
  await add.fill('Buy a rental home');
  await addButton.click();
  await expect(goals.getByTestId('custom-goal-row')).toHaveCount(3);

  // Edit one in place and remove another.
  await goals
    .getByRole('textbox', { name: 'Custom goal 2', exact: true })
    .fill('Pay for three college funds');
  await goals.getByRole('button', { name: 'Remove custom goal 3' }).click();
  await expect(goals.getByTestId('custom-goal-row')).toHaveCount(2);
  // An emptied goal stops the save and says why.
  await goals.getByRole('textbox', { name: 'Custom goal 1', exact: true }).fill('');
  await expect(goals).toContainText('Write the goal or remove it');
  await page.getByRole('button', { name: 'Save as Draft' }).first().click();
  await expect(page.getByText('Fix the custom goals marked below.')).toBeVisible();
  await goals
    .getByRole('textbox', { name: 'Custom goal 1', exact: true })
    .fill('Sell the business in five years');

  await page.getByRole('button', { name: 'Save as Draft' }).first().click();
  await expect(page.getByText('Plan saved.')).toBeVisible();

  // Kept: Goals & Strategies names them, and they are there when the step is opened again.
  await step(page, 'Goals & Strategies');
  const line = page.getByTestId('plan-goals-line');
  await expect(line).toContainText('Sell the business in five years');
  await expect(line).toContainText('Pay for three college funds');
  await expect(line).not.toContainText('Other (specify)');
  await step(page, 'Client & Plan Details');
  const again = page.getByTestId('custom-goals');
  await expect(again.getByRole('textbox', { name: 'Custom goal 1', exact: true })).toHaveValue(
    'Sell the business in five years',
  );
  await expect(again.getByRole('textbox', { name: 'Custom goal 2', exact: true })).toHaveValue(
    'Pay for three college funds',
  );
  await expect(again.getByTestId('custom-goals-count')).toHaveText('2 of 20');
});

test('R13: a goal typed but not added is saved with the step, or the save says why not', async ({
  page,
}) => {
  await openPlan(page, 'Mitchell', `${year} Tax Plan`);
  await step(page, 'Client & Plan Details');
  const goals = page.getByTestId('custom-goals');
  await goals.getByLabel('Add a custom goal').fill('Buy a second home (sample)');
  await page.getByRole('button', { name: 'Save as Draft' }).first().click();
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'SAVED');
  await expect(goals.getByRole('textbox', { name: 'Custom goal 1', exact: true })).toHaveValue(
    'Buy a second home (sample)',
  );
  await expect(goals.getByLabel('Add a custom goal')).toHaveValue('');

  // One that cannot be added stops the save, and stays to be corrected.
  await goals.getByLabel('Add a custom goal').fill('BUY A SECOND HOME (sample)');
  await page.getByRole('button', { name: 'Save as Draft' }).first().click();
  await expect(
    page.getByText('The custom goal you typed is not added yet. This goal is already on the plan.'),
  ).toBeVisible();
  await expect(goals.getByLabel('Add a custom goal')).toHaveValue('BUY A SECOND HOME (sample)');
  await expect(goals.getByTestId('custom-goal-row')).toHaveCount(1);
});

test('R13: a plan takes at most 20 custom goals', async ({ page }) => {
  await openPlan(page, 'Mitchell', `${year} Tax Plan`);
  await step(page, 'Client & Plan Details');
  const goals = page.getByTestId('custom-goals');
  const add = goals.getByLabel('Add a custom goal');
  for (let i = 1; i <= 20; i += 1) {
    await add.fill(`Custom goal number ${i}`);
    await add.press('Enter');
  }
  await expect(goals.getByTestId('custom-goal-row')).toHaveCount(20);
  await expect(goals.getByTestId('custom-goals-count')).toHaveText('20 of 20');
  await expect(add).toBeDisabled();
  await expect(goals.getByTestId('custom-goal-add')).toBeDisabled();
  await expect(goals).toContainText('the most a plan takes');
  // Removing one makes room again.
  await goals.getByRole('button', { name: 'Remove custom goal 20' }).click();
  await expect(add).toBeEnabled();
  await add.fill('Custom goal number 20');
  await add.press('Enter');
  await expect(goals.getByTestId('custom-goals-count')).toHaveText('20 of 20');
  // All 20 are saved.
  await page.getByRole('button', { name: 'Save as Draft' }).first().click();
  await expect(page.getByText('Plan saved.')).toBeVisible();
  await expect(page.getByTestId('custom-goals-count')).toHaveText('20 of 20');
  await expect(page.getByTestId('custom-goals').getByTestId('custom-goal-row')).toHaveCount(20);
});

test('R04: staff share a plan file with the client, and the Client Plan shows exactly what the client is given', async ({
  page,
}) => {
  await openPlan(page, 'Mitchell', `${year} Tax Plan`);
  await step(page, 'Implementation');
  const docs = page.getByTestId('step-docs');
  await expect(docs.getByTestId('docs-sharing-note')).toContainText(
    'A file stays internal until you share it',
  );
  // The plan has one file attached (the mock's seed).
  const row = docs.getByTestId('plan-doc-row');
  await expect(row).toHaveCount(1);
  // Attached is not shared.
  await expect(row).toContainText('Internal only');
  const share = row.getByRole('checkbox');
  await expect(share).not.toBeChecked();

  // Review & Save: the Internal Work, and the Client Plan apart from it.
  await step(page, 'Review & Save');
  const review = page.getByTestId('step-review');
  await expect(review.getByTestId('internal-work-note')).toBeVisible();
  await expect(review.getByTestId('review-internal-notes')).toContainText('Staff only');
  await expect(review.getByTestId('review-files')).toHaveText(
    '1 attached · 0 shared with the client',
  );
  await review.getByRole('tab', { name: 'Client Plan' }).click();
  const client = review.getByTestId('client-plan');
  await expect(client.getByTestId('client-plan-sent')).toContainText('Not sent yet');
  await expect(client.getByTestId('client-plan-files')).toContainText(
    'No file is shared with the client.',
  );
  await expect(client.getByTestId('client-plan-internal')).toContainText(
    '1 attached file that is not shared',
  );
  // The Internal Work is not shown on the client side.
  await expect(review.getByTestId('readiness')).toHaveCount(0);
  await expect(review.getByTestId('plan-history')).toHaveCount(0);

  // The note for the client is written here and shows in the preview.
  await expect(client.getByTestId('client-note-save')).toBeDisabled();
  await client.getByLabel('Note for the client').fill('Please read the summary first (sample).');
  await client.getByTestId('client-note-save').click();
  await expect(page.getByText('Note for the client saved.')).toBeVisible();
  await expect(client.getByTestId('client-plan-note-text')).toHaveText(
    'Please read the summary first (sample).',
  );
  await expect(client.getByTestId('client-plan-strategies').getByRole('listitem')).not.toHaveCount(
    0,
  );
  await expect(client.getByTestId('client-plan-total')).toContainText('Projected savings');

  // Share the file: it is on the Client Plan, to go with the next version sent.
  await client.getByRole('link', { name: 'Share files in Implementation Plan' }).click();
  await expect(page.getByTestId('step-docs')).toBeVisible();
  await page.getByTestId('plan-doc-row').getByRole('checkbox').click();
  await expect(page.getByText('Shared with the client.', { exact: true })).toBeVisible();
  await expect(page.getByTestId('plan-doc-row')).toContainText('Shared with client');
  await step(page, 'Review & Save');
  await expect(page.getByTestId('review-files')).toHaveText(
    '1 attached · 1 shared with the client',
  );
  await page.getByTestId('step-review').getByRole('tab', { name: 'Client Plan' }).click();
  const file = page.getByTestId('client-plan-file');
  await expect(file).toHaveCount(1);
  await expect(file).toContainText('Goes with the next version sent');
  await expect(page.getByTestId('client-plan-internal')).toContainText('none now');

  // Stop sharing: the file is off the Client Plan again.
  await step(page, 'Implementation');
  await page.getByTestId('plan-doc-row').getByRole('checkbox').click();
  await expect(page.getByText('No longer shared with the client.')).toBeVisible();
  await expect(page.getByTestId('plan-doc-row')).toContainText('Internal only');
});

test('R04: the note for the client is kept while it is written, and another person’s is never overwritten unseen', async ({
  page,
}) => {
  await openPlan(page, 'Mitchell', `${year} Tax Plan`);
  await step(page, 'Review & Save');
  const review = page.getByTestId('step-review');
  const note = review.getByLabel('Note for the client');
  await review.getByRole('tab', { name: 'Client Plan' }).click();
  await note.fill('A note being written (sample).');
  // The other side and back: still there.
  await review.getByRole('tab', { name: 'Internal Work' }).click();
  await review.getByRole('tab', { name: 'Client Plan' }).click();
  await expect(note).toHaveValue('A note being written (sample).');
  // Leaving asks first.
  await page.getByTestId('plan-cancel').click();
  await expect(page.getByTestId('leave-prompt')).toBeVisible();
  await page.getByRole('button', { name: 'Keep Editing' }).click();
  await page.getByTestId('open-document-view').click();
  await expect(page.getByTestId('leave-guard')).toBeVisible();
  await page.getByRole('button', { name: 'Stay on this page' }).click();
  await expect(note).toHaveValue('A note being written (sample).');

  // Someone else wrote the note meanwhile: both are shown, and staff choose.
  await page.evaluate(() => sessionStorage.setItem('firmivra-mock:tax-plan-other-save', 'on'));
  await review.getByTestId('client-note-save').click();
  const clash = review.getByTestId('client-note-clash');
  await expect(clash).toContainText('A note from Alex (sample).');
  await expect(note).toHaveValue('A note being written (sample).');
  await expect(review.getByTestId('client-note-save')).toBeDisabled();
  await clash.getByRole('button', { name: 'Keep mine' }).click();
  await review.getByTestId('client-note-save').click();
  await expect(page.getByText('Note for the client saved.')).toBeVisible();
  await expect(review.getByTestId('client-plan-note-text')).toHaveText(
    'A note being written (sample).',
  );
});

test('R04: Preview as Client shows the note and the shared files, read-only', async ({ page }) => {
  await openPlan(page, 'Mitchell', `${year} Tax Plan`);
  await step(page, 'Implementation');
  await page.getByTestId('plan-doc-row').getByRole('checkbox').click();
  await expect(page.getByText('Shared with the client.', { exact: true })).toBeVisible();
  await step(page, 'Review & Save');
  await page.getByTestId('step-review').getByRole('tab', { name: 'Client Plan' }).click();
  await page.getByLabel('Note for the client').fill('Please read the summary first (sample).');
  await page.getByTestId('client-note-save').click();
  await expect(page.getByText('Note for the client saved.')).toBeVisible();
  await page.getByTestId('preview-as-client').click();
  const preview = page.getByTestId('client-preview');
  await expect(preview.getByTestId('client-plan-note-text')).toHaveText(
    'Please read the summary first (sample).',
  );
  await expect(preview.getByTestId('preview-file')).toHaveText('Client_Document.pdf');
  await expect(preview.getByTestId('client-plan-strategies').getByRole('listitem')).not.toHaveCount(
    0,
  );
  await expect(preview.getByRole('textbox')).toHaveCount(0);
  await expect(preview).not.toContainText('Internal');
});

test('R04: a sent plan says which version the client has, and its files go with the version', async ({
  page,
}) => {
  await openPlan(page, 'Mitchell', `${year} Tax Plan`);
  await step(page, 'Implementation');
  const docs = page.getByTestId('step-docs');
  await docs.getByTestId('plan-doc-row').getByRole('checkbox').click();
  await expect(page.getByText('Shared with the client.', { exact: true })).toBeVisible();
  // The plan is read again after the change: the row says so once it has been.
  await expect(docs.getByTestId('plan-doc-row')).toContainText('Shared with client');

  await action(page, 'Finalize Plan').click();
  await expect(page.getByText('Plan finalized.')).toBeVisible();
  await action(page, 'Staff Sign-off').click();
  await expect(page.getByText('Staff sign-off recorded.')).toBeVisible();
  await action(page, 'Send to Client').click();
  // The mock's planning clients have no portal login: the dialog says so before the send.
  await expect(dialog(page).getByTestId('no-portal-login')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('plan-editor')).toContainText('Awaiting Client Review');

  await step(page, 'Review & Save');
  const review = page.getByTestId('step-review');
  await review.getByRole('tab', { name: 'Client Plan' }).click();
  const client = review.getByTestId('client-plan');
  await expect(client.getByTestId('client-plan-sent')).toContainText('The client has version');
  await expect(client.getByTestId('client-plan-sent')).toContainText('It matches what is shown');
  await expect(client.getByTestId('client-plan-file')).toContainText('With the client now');
  // The content is locked once sent: the note is changed by a revision.
  await expect(client.getByLabel('Note for the client')).toBeDisabled();
  await expect(client.getByTestId('client-note-locked')).toBeVisible();

  // The history says each step in words.
  await review.getByRole('tab', { name: 'Internal Work' }).click();
  const history = review.getByTestId('plan-history');
  await expect(history).toContainText('Staff sign-off recorded');
  await expect(history).not.toContainText(/[A-Z]+_[A-Z]+/);

  // The kept version names the file given with it.
  await review.getByTestId('view-version').first().click();
  await expect(dialog(page).getByTestId('version-client')).toContainText('Client_Document.pdf');
});

test('R04: the Client Plan fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPlan(page, 'Mitchell', `${year} Tax Plan`);
  await step(page, 'Review & Save');
  await page.getByTestId('step-review').getByRole('tab', { name: 'Client Plan' }).click();
  await expect(page.getByTestId('client-plan-preview')).toBeVisible();
  await expect(page.getByTestId('client-plan-total')).toBeVisible();
  await noSidewaysScroll(page);
});

test('R04: the portal shows the firm’s note and only the files shared with the plan', async ({
  page,
}) => {
  // A plan with no shared file says so; the firm's other files are never listed.
  await page.goto(portal('/lvp/tax-plans'));
  await page
    .getByTestId('tax-plan-row')
    .filter({ hasText: '2025 Year-End Plan (sample)' })
    .getByRole('link')
    .click();
  await expect(page.getByTestId('page-title')).toHaveText('2025 Year-End Plan (sample)', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('plan-files-empty')).toHaveText(
    'There are no files for you to open with this plan.',
  );
  await expect(page.getByTestId('plan-client-note')).toHaveCount(0);

  await page.goto(portal('/lvp/tax-plans'));
  await page
    .getByTestId('tax-plan-row')
    .filter({ hasText: '2026 Tax Strategy (sample)' })
    .getByRole('link')
    .click();
  await expect(page.getByTestId('page-title')).toHaveText('2026 Tax Strategy (sample)', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('plan-client-note')).toContainText('A note from the firm');
  await expect(page.getByTestId('plan-client-note')).toContainText(
    'We focused on your retirement accounts this year.',
  );
  const files = page.getByTestId('plan-files');
  await expect(files.getByRole('listitem')).toHaveCount(2);
  await expect(files).toContainText('Plan_Summary_2026_sample.pdf');
  await expect(files).toContainText('Retirement_Worksheet_sample.pdf');
  await expect(
    files.getByRole('button', { name: 'View Plan_Summary_2026_sample.pdf' }),
  ).toBeVisible();
  // Download asks for the file's own short-lived link.
  await files.getByRole('button', { name: 'Download Plan_Summary_2026_sample.pdf' }).click();
  await expect(page.getByTestId('plan-files-error')).toHaveCount(0);
});

test('R04: a file shared to view only opens, with no Download', async ({ page }) => {
  await page.addInitScript(() =>
    window.sessionStorage.setItem('fv-mock-view-only', 'Plan_Summary_2026_sample.pdf'),
  );
  await page.goto(portal('/lvp/tax-plans'));
  await page
    .getByTestId('tax-plan-row')
    .filter({ hasText: '2026 Tax Strategy (sample)' })
    .getByRole('link')
    .click();
  const file = page
    .getByTestId('plan-files')
    .getByRole('listitem')
    .filter({ hasText: 'Plan_Summary_2026_sample.pdf' });
  await expect(file.getByTestId('view-only')).toHaveText('View only', { timeout: 60_000 });
  await expect(file.getByRole('button', { name: /^View/ })).toBeVisible();
  await expect(file.getByRole('button', { name: /^Download/ })).toHaveCount(0);
  await expect(
    page.getByTestId('plan-files').getByRole('button', { name: /^Download/ }),
  ).toHaveCount(1);
});

test('R04: the portal plan with its files fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal('/lvp/tax-plans'));
  await page
    .getByTestId('tax-plan-row')
    .filter({ hasText: '2026 Tax Strategy (sample)' })
    .getByRole('link')
    .click();
  await expect(page.getByTestId('plan-files')).toBeVisible({ timeout: 60_000 });
  await noSidewaysScroll(page);
  // Each strategy's name, category and savings stand apart, the category in words.
  const strategies = page.getByTestId('plan-strategies').getByRole('listitem');
  await expect(strategies).toHaveCount(3);
  await expect(strategies.nth(0)).toContainText('Retirement');
  await expect(strategies.nth(1)).toContainText('Deductions');
  await expect(strategies.nth(2)).toContainText('Estate & Other');
  await expect(page.getByTestId('plan-strategies')).not.toContainText(/[A-Z]{4,}/);
  const overlaps = await strategies.evaluateAll((rows) =>
    rows.flatMap((row) => {
      // The text's own boxes: text can spill out of its element.
      const boxes = [...row.children].map((part) => {
        const range = document.createRange();
        range.selectNodeContents(part);
        return [...range.getClientRects()];
      });
      return boxes.flatMap((mine, i) =>
        boxes
          .slice(i + 1)
          .flat()
          .filter((b) =>
            mine.some(
              (a) =>
                a.left < b.right - 1 &&
                b.left < a.right - 1 &&
                a.top < b.bottom - 1 &&
                b.top < a.bottom - 1,
            ),
          )
          .map(() => row.textContent),
      );
    }),
  );
  expect(overlaps).toEqual([]);
});

test('R11-R12: the method of a manual approval is chosen from the list and kept with the approval', async ({
  page,
}) => {
  await openPlan(page, 'Davis', `${year} S-Corp Review`);
  await expect(page.getByTestId('plan-editor')).toContainText('Awaiting Client Review');
  await action(page, 'Record Client Approval').click();
  const d = page.getByTestId('approval-dialog');
  const method = d.getByLabel('Approval method *');
  // Nothing is chosen for the staff member, and the five methods are offered.
  await expect(method).toHaveValue('');
  await expect(method.getByRole('option')).toHaveText([
    'Choose a method…',
    'Email',
    'Phone',
    'In person',
    'Signed document',
    'Other',
  ]);
  const record = dialog(page).getByRole('button', { name: 'Record Approval' });
  // Without a method or a note the approval is not recorded, and each field says why.
  await record.click();
  await expect(d).toContainText('Choose how the approval reached the firm');
  await expect(d).toContainText('Write how the approval was documented');
  await expect(page.getByTestId('plan-editor')).toContainText('Awaiting Client Review');
  await d.getByLabel('How it was approved *').fill('Signed copy on file (fake).');
  await record.click();
  await expect(d).toContainText('Choose how the approval reached the firm');
  await method.selectOption('SIGNED_DOCUMENT');
  await record.click();
  await expect(page.getByText('Client approval recorded.')).toBeVisible();
  await expect(page.getByTestId('plan-editor')).toContainText('Client Approved');

  await page.getByText(/^Readiness checklist/).click();
  const approvals = page.getByTestId('plan-approvals');
  await expect(approvals).toContainText('documented manual approval');
  await expect(approvals.getByTestId('approval-method')).toContainText('Signed document');
  // The note is the staff member's own words, without the method written into it.
  await expect(approvals).toContainText('Signed copy on file (fake).');
  await expect(approvals).not.toContainText('Signed document: Signed copy');

  // The version's own history names the method too.
  await step(page, 'Review & Save');
  await page.getByTestId('step-review').getByTestId('view-version').first().click();
  await expect(dialog(page).getByTestId('version-approval')).toContainText(
    'documented manual approval, signed document',
  );
});
