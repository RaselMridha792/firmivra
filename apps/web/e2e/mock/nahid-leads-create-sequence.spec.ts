// Octavia's Leads Review 3, R2 19: Add New Lead shows a chosen sequence's steps before Save Lead
// (the action, internal reminder or outreach the owner sends, the owner, and the date and time
// with the firm's zone). Each step can be changed or left out for this lead only, and Save Lead
// saves the lead with those steps in one request. Nothing is sent. Mock mode, as the Owner.
// Synthetic data only.
import { expect, type Page, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);

async function openDialog(page: Page, last: string) {
  await page.goto(`http://app.localhost:${port}/leads`);
  await page.getByRole('button', { name: 'Add New Lead' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('First name').fill('Quinn');
  await dialog.getByLabel('Last name').fill(last);
  await dialog
    .getByRole('textbox', { name: 'Email' })
    .fill(`quinn.${last.toLowerCase()}@example.test`);
  return dialog;
}

test('R2 19: the steps show before Save Lead, one changed and one left out, and are saved with the lead', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const dialog = await openDialog(page, 'Seqfake');
  await dialog.getByLabel('Assigned staff').selectOption({ label: 'Morgan Avery' });
  await dialog
    .getByLabel('Follow-up sequence (optional)')
    .selectOption({ label: 'New lead welcome' });
  const preview = dialog.getByTestId('sequence-preview');
  const steps = preview.getByTestId('sequence-step');
  await expect(steps).toHaveCount(2);
  await expect(steps.nth(0)).toContainText('Call');
  await expect(steps.nth(0)).toContainText('Internal reminder');
  await expect(steps.nth(1)).toContainText('Email');
  await expect(steps.nth(1)).toContainText('Outreach (you send it)');
  // "The lead's owner" steps name the staff member chosen above.
  await expect(steps.getByTestId('sequence-step-owner')).toHaveText([
    'Owner: Morgan Avery',
    'Owner: Morgan Avery',
  ]);
  // The date and time are the firm's, labelled with its zone.
  await expect(dialog.getByLabel(/^Step 1 date and time \(.+\)$/)).toBeVisible();
  await expect(dialog.getByTestId('lead-create-sequence')).toContainText('Nothing is sent');
  await preview.screenshot({ path: test.info().outputPath('create-sequence-preview-1440.png') });

  await dialog.getByLabel(/^Step 1 date and time/).fill('2031-03-04T11:30');
  await dialog.getByRole('button', { name: 'Leave out step 2' }).click();
  await expect(steps).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Save Lead' }).click();
  await expect(dialog).toHaveCount(0);

  // The lead has the one changed step, as its next action, under a running sequence.
  await page
    .getByRole('link', { name: /Quinn Seqfake/ })
    .first()
    .click();
  const panel = page.getByTestId('next-action-panel');
  await expect(panel.getByTestId('next-action-what')).toHaveText('Call', { timeout: 60_000 });
  await expect(panel.getByTestId('next-action-when')).toContainText('Mar 4, 2031 at 11:30 AM');
  // The panel shortens names ("M. Avery"), as on the rest of the header.
  await expect(panel.getByTestId('next-action-owner')).toHaveText('Owner: M. Avery');
  await page
    .getByRole('navigation', { name: 'Lead profile' })
    .getByRole('link', { name: 'Tasks', exact: true })
    .click();
  const card = page.getByTestId('card-sequences');
  await expect(card).toContainText('New lead welcome');
  await expect(card).toContainText('Running');
});

test('R2 19: with every step left out, Save Lead asks first and saves nothing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const dialog = await openDialog(page, 'Noseqfake');
  await dialog
    .getByLabel('Follow-up sequence (optional)')
    .selectOption({ label: 'New lead welcome' });
  // Unassigned: the owner is known once the lead is saved.
  await expect(dialog.getByTestId('sequence-step-owner').first()).toHaveText(
    "Owner: The lead's owner when saved (you or the routing rule)",
  );
  await dialog.getByRole('button', { name: 'Leave out step 2' }).click();
  await dialog.getByRole('button', { name: 'Leave out step 1' }).click();
  await expect(dialog.getByTestId('lead-create-sequence')).toContainText('Every step is left out.');
  await dialog.getByRole('button', { name: 'Save Lead' }).click();
  await expect(dialog.getByTestId('lead-create-sequence-error')).toHaveText(
    'Keep at least one step, or choose None for the sequence.',
  );
  await expect(dialog).toBeVisible();
  // None saves the lead without a sequence.
  await dialog.getByLabel('Follow-up sequence (optional)').selectOption({ label: 'None' });
  await expect(dialog.getByTestId('lead-create-sequence-error')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save Lead' }).click();
  await expect(dialog).toHaveCount(0);
});

test('R2 19: on a phone the steps fit the dialog', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const dialog = await openDialog(page, 'Phonefake');
  await dialog
    .getByLabel('Follow-up sequence (optional)')
    .selectOption({ label: 'New lead welcome' });
  const preview = dialog.getByTestId('sequence-preview');
  await expect(preview.getByTestId('sequence-step')).toHaveCount(2);
  await preview.scrollIntoViewIfNeeded();
  const box = await preview.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(375);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
  await preview.screenshot({ path: test.info().outputPath('create-sequence-preview-375.png') });
});
