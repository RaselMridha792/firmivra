import { expect, type Page, test } from '@playwright/test';

// Staff Management Review 3, rows R01, R04 and R07, in mock mode (playwright.mock.config.ts) as
// the Owner. The mock keeps its data in the page, so each test moves between pages by their links.
// Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

async function toStep4(page: Page, first: string, last: string, email: string) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/team/new'));
  await page.getByLabel('First Name *').fill(first, { timeout: 60_000 });
  await page.getByLabel('Last Name *').fill(last);
  await page.getByLabel('Work Email *').fill(email);
  await page.getByRole('button', { name: /Department\(s\) \*/ }).click();
  await page.getByRole('checkbox', { name: 'Tax' }).check();
  await page.keyboard.press('Escape');
  await page.getByLabel('Job Title *').fill('Tax Preparer');
  await page.getByLabel('Role *').selectOption({ label: 'Tax Preparer' });
  // R01: no step before the last one offers to email anyone.
  await expect(page.getByLabel('Send welcome email with login instructions')).toHaveCount(0);
  await expect(page.getByTestId('invite-later-note')).toBeVisible();
  await page.getByRole('button', { name: 'Next: Role & Permissions' }).click();
  await expect(page).toHaveURL(/\/team\/new\/permissions\?draft=/, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Next: Access & Security' }).click();
  await expect(page).toHaveURL(/\/team\/new\/security\?draft=/, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Next: Additional Details' }).click();
  await expect(page).toHaveURL(/\/team\/new\/details\?draft=/, { timeout: 30_000 });
}

const directoryRow = async (page: Page, name: string) => {
  await page.getByRole('link', { name: 'Staff Management' }).first().click();
  await page.getByLabel('Search staff').fill(name.split(' ')[1] ?? name);
  return page.getByRole('row').filter({ hasText: name });
};

test('R01: Save Staff Record sends nothing; Send Invitation confirms the recipient first', async ({
  page,
}) => {
  await toStep4(page, 'Nadia', 'Frost', 'nadia.frost@example.test');
  // Save and Send are two separate buttons.
  await expect(page.getByRole('button', { name: 'Save Staff Record' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send Invitation', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save Staff Record' }).click();
  await expect(page).toHaveURL(/\/team\/[0-9a-f-]{36}\/created$/, { timeout: 30_000 });

  // Saved, not sent.
  await expect(page.getByTestId('page-title')).toHaveText('Staff Record Saved');
  await expect(page.getByTestId('created-state')).toHaveText('Invitation not sent');
  await expect(page.getByTestId('created-summary-line')).toContainText(
    'No welcome email was sent yet',
  );

  // The directory says the same, and offers Send (not Resend).
  const row = await directoryRow(page, 'Nadia Frost');
  await expect(row.getByTestId('staff-status')).toHaveText('Invitation not sent');
  await expect(row).toContainText('Account created · invitation not sent');
  await page.getByRole('button', { name: 'Actions for Nadia Frost' }).click();
  await expect(page.getByRole('menuitem', { name: 'Resend Invitation' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Send Invitation' }).click();

  // The recipient is shown first; Cancel sends nothing.
  const dialog = page.getByRole('dialog', { name: 'Send Invitation' });
  await expect(dialog.getByTestId('invite-recipient')).toContainText('Nadia Frost');
  await expect(dialog.getByTestId('invite-recipient')).toContainText('nadia.frost@example.test');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(row.getByTestId('staff-status')).toHaveText('Invitation not sent');

  // Confirmed: the state moves to Invitation sent, and the action becomes Resend.
  await page.getByRole('button', { name: 'Actions for Nadia Frost' }).click();
  await page.getByRole('menuitem', { name: 'Send Invitation' }).click();
  await dialog.getByRole('button', { name: 'Confirm & Send Invitation' }).click();
  await expect(page.getByTestId('staff-result')).toHaveText(
    'The invitation was emailed to nadia.frost@example.test.',
  );
  await expect(row.getByTestId('staff-status')).toHaveText('Invitation sent');
  await page.getByRole('button', { name: 'Actions for Nadia Frost' }).click();
  await expect(page.getByRole('menuitem', { name: 'Resend Invitation' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Someone who joined reads Active: three different states.
  await page.getByLabel('Search staff').fill('Marcus');
  await expect(
    page.getByRole('row').filter({ hasText: 'Marcus Bell' }).getByTestId('staff-status'),
  ).toHaveText('Active');
});

test('R01: Send Invitation on the last step waits for the confirmed recipient', async ({
  page,
}) => {
  await toStep4(page, 'Omar', 'Reyes', 'omar.reyes@example.test');
  await page.getByRole('button', { name: 'Send Invitation', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Send Invitation' });
  await expect(dialog.getByTestId('invite-recipient')).toContainText('omar.reyes@example.test');
  // Cancel: still on the form, nothing made.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/team\/new\/details\?draft=/);
  await page.getByRole('button', { name: 'Send Invitation', exact: true }).click();
  await dialog.getByRole('button', { name: 'Confirm & Send Invitation' }).click();
  await expect(page).toHaveURL(/\/team\/[0-9a-f-]{36}\/created$/, { timeout: 30_000 });
  await expect(page.getByTestId('page-title')).toHaveText('Staff Account Created Successfully!');
  await expect(page.getByTestId('created-state')).toHaveText('Invitation sent');
  // The profile uses the same words.
  await page.getByRole('link', { name: 'View Staff Profile' }).click();
  await expect(page.getByText('Invitation sent').first()).toBeVisible({ timeout: 30_000 });
});

const CSV = [
  'First Name,Last Name,Work Email,Role,Department',
  'Ivy,Stone,ivy.stone@example.test,Staff,Tax',
  'Ben,Cole,not-an-email,Staff,Tax',
  'Luis,Vega,luis.vega@example.test,Staff,Tax',
].join('\n');

test('R04 and R01: import results keep Created, Updated, Skipped and Failed apart; invite off sends none', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/team/import'));
  await page.locator('input[type=file]').setInputFiles({
    name: 'staff.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(CSV),
  });
  await page
    .getByTestId('import-map')
    .getByRole('button', { name: 'Validate & Preview' })
    .click({ timeout: 30_000 });
  const preview = page.getByTestId('import-preview');
  await expect(preview).toContainText('2New staff to create');
  await expect(preview).toContainText('1Rows with errors');
  await preview.getByLabel('Send invitations to the new staff now').uncheck();
  await expect(preview).toContainText('Invitation not sent');
  await preview.getByRole('button', { name: 'Import 2 Staff' }).click();

  const results = page.getByTestId('import-results');
  const outcomes = results.getByTestId('import-outcomes');
  await expect(outcomes).toContainText('2Created');
  await expect(outcomes).toContainText('0Updated');
  // The row the preview refused is skipped, not a failure.
  await expect(outcomes).toContainText('1Skipped');
  await expect(outcomes).toContainText('0Failed');
  const invitations = results.getByTestId('import-invitations');
  await expect(invitations).toContainText('0Invitations sent');
  await expect(invitations).toContainText('2Invitation not sent');
  const problems = results.getByRole('table', { name: 'Skipped and failed rows' });
  await expect(problems.getByRole('row').filter({ hasText: 'Skipped' })).toContainText(
    'Enter a valid work email',
  );

  // The problem rows download as a CSV.
  const link = results.getByRole('link', { name: 'Download Problem Rows' });
  await expect(link).toHaveAttribute('download', 'staff-import-problem-rows.csv');
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toBe('staff-import-problem-rows.csv');

  // The directory agrees: the imported people were not invited.
  await results.getByRole('link', { name: 'Go to Staff Management' }).click();
  await page.getByLabel('Search staff').fill('Vega');
  const row = page.getByRole('row').filter({ hasText: 'Luis Vega' });
  await expect(row.getByTestId('staff-status')).toHaveText('Invitation not sent');
});

test('Add Staff: an email or Employee ID already at the firm is said on its own field', async ({
  page,
}) => {
  await page.goto(app('/team/new'));
  const email = page.getByLabel('Work Email *');
  await expect(email).toBeVisible({ timeout: 60_000 });
  // On leaving the field, whatever the capitals; another address clears it.
  await email.fill('Hana.Kim@lvp.test');
  await email.press('Tab');
  const taken = page.getByText('This email already belongs to a member or an open invitation.');
  await expect(taken).toBeVisible();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await email.fill('tess.lane@example.test');
  await expect(taken).toHaveCount(0);

  await toStep4(page, 'Tess', 'Lane', 'tess.lane@example.test');
  const employeeId = page.getByLabel('Employee ID (Optional)');
  await employeeId.fill('emp001');
  await page.getByRole('button', { name: 'Save Staff Record' }).click();
  await expect(
    page.getByText('Another member at your firm already has this Employee ID.').first(),
  ).toBeVisible();
  await expect(employeeId).toHaveAttribute('aria-invalid', 'true');
  await employeeId.fill('EMP901');
  await page.getByRole('button', { name: 'Save Staff Record' }).click();
  await expect(page).toHaveURL(/\/team\/[^/]+\/created$/, { timeout: 30_000 });
});

test('R04 and R07: a draft says what it holds, and reopens with pay, fields and its file', async ({
  page,
}) => {
  await toStep4(page, 'Priya', 'Nair', 'priya.nair@example.test');
  await page.getByLabel('Employee ID (Optional)').fill('EMP900');
  await page.getByLabel('Pay Type').selectOption({ label: 'Hourly' });
  await page.getByLabel('Pay Rate / Salary').fill('42.50');
  await expect(page.getByText('Kept with your draft, restricted.')).toBeVisible();
  await expect(page.getByText(/never saved in a draft/i)).toHaveCount(0);

  // A file saved with the draft.
  await page.locator('input[type="file"]').setInputFiles({
    name: 'offer-letter.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 synthetic'),
  });
  const docs = page.getByTestId('staff-documents');
  await docs.getByRole('button', { name: 'Save offer-letter.pdf with this draft' }).click();
  await expect(docs.getByRole('button', { name: /^Save offer-letter\.pdf/ })).toHaveCount(0, {
    timeout: 30_000,
  });

  await page.getByRole('button', { name: 'Save as Draft' }).click();
  const saved = page.getByTestId('draft-saved');
  await expect(saved).toContainText('Account Information');
  await expect(saved).toContainText('Additional Details');
  await expect(saved).toContainText('Compensation (restricted)');
  await expect(saved).toContainText('1 file');

  // The Drafts list names the sections and the file count, never an amount.
  await page.getByRole('link', { name: 'Staff Management' }).first().click();
  await page.getByRole('combobox', { name: 'Status' }).selectOption('drafts');
  const row = page
    .getByRole('table', { name: 'Staff drafts' })
    .getByRole('row')
    .filter({ hasText: 'Priya Nair' });
  await expect(row.getByTestId('draft-holds')).toContainText('Compensation');
  await expect(row.getByTestId('draft-holds')).toContainText('1 file');
  await expect(row).not.toContainText('42.5');

  // Reopened: pay, the other fields and the file are all there.
  await row.getByRole('link', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/team\/new\/details\?draft=/, { timeout: 30_000 });
  await expect(page.getByLabel('Pay Rate / Salary')).toHaveValue('42.50');
  await expect(page.getByLabel('Pay Type')).toHaveValue('HOURLY');
  await expect(page.getByLabel('Employee ID (Optional)')).toHaveValue('EMP900');
  await expect(page.getByTestId('staff-documents')).toContainText('offer-letter.pdf');
  // Still a draft: no account and no invitation came of it.
  await page.getByRole('link', { name: 'Staff Management' }).first().click();
  await page.getByLabel('Search staff').fill('Nair');
  await expect(page.getByTestId('staff-name')).toHaveCount(0);
});
