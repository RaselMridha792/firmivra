import { expect, type Page, test } from '@playwright/test';

// Staff Management Review 3, rows R08 to R11, in mock mode (playwright.mock.config.ts), signed in
// as the Owner. The mock's sixth member is Hana Kim; Marketing's only member, Victor Lane, is
// inactive; Tax has two active, one invited and one locked. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const HANA = '0199c0a0-0a00-7000-8000-000000000006';

const desktop = (page: Page) => page.setViewportSize({ width: 1440, height: 1000 });
const save = (page: Page) => page.getByRole('button', { name: 'Save Changes' }).click();

async function openHana(page: Page) {
  await page.goto(app(`/team/${HANA}`));
  await expect(page.getByLabel('First Name *')).toHaveValue('Hana', { timeout: 60_000 });
}

test('R08: Clear Date removes the start, hire and end dates, and they stay removed', async ({
  page,
}) => {
  await desktop(page);
  await openHana(page);
  const start = page.getByLabel('Start Date', { exact: true });
  const hire = page.getByLabel('Hire Date');
  const end = page.getByLabel('End Date (if applicable)');
  await start.fill('2026-11-16');
  await hire.fill('2026-11-01');
  await end.fill('2026-12-31');
  await save(page);
  await expect(page.getByTestId('edit-saved')).toHaveText('Changes saved for Hana Kim.');
  await expect(end).toHaveValue('2026-12-31');

  // Each date has its own Clear button while it holds a date.
  await page.getByRole('button', { name: 'Clear Start Date' }).click();
  await page.getByRole('button', { name: 'Clear Hire Date' }).click();
  await page.getByRole('button', { name: 'Clear End Date' }).click();
  for (const field of [start, hire, end]) await expect(field).toHaveValue('');
  await expect(page.getByRole('button', { name: /^Clear .* Date$/ })).toHaveCount(0);
  await save(page);
  await expect(page.getByTestId('edit-saved')).toHaveText('Changes saved for Hana Kim.');
  for (const field of [start, hire, end]) await expect(field).toHaveValue('');

  // A later save of something else does not bring them back.
  await page.getByLabel('Job Title *').fill('Senior Payroll Specialist');
  await save(page);
  await expect(page.getByTestId('edit-saved')).toHaveText('Changes saved for Hana Kim.');
  await expect(page.getByLabel('Job Title *')).toHaveValue('Senior Payroll Specialist');
  for (const field of [start, hire, end]) await expect(field).toHaveValue('');
});

test('R08: a half-typed date is not saved as removed; Clear Date empties it', async ({ page }) => {
  await desktop(page);
  await openHana(page);
  const hire = page.getByLabel('Hire Date');
  const before = await hire.inputValue();
  expect(before).not.toBe('');
  // One part of the date deleted by keyboard: the browser now reports an empty value.
  await hire.focus();
  await page.keyboard.press('Backspace');
  await expect(page.getByText('This date is not complete.')).toBeVisible();
  await save(page);
  await expect(page.getByTestId('edit-saved')).toHaveCount(0);
  await expect(hire).toBeFocused();

  await page.getByRole('button', { name: 'Clear Hire Date' }).click();
  await expect(page.getByText('This date is not complete.')).toHaveCount(0);
  await expect(hire).toHaveValue('');
  await save(page);
  await expect(page.getByTestId('edit-saved')).toHaveText('Changes saved for Hana Kim.');
  await expect(hire).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Clear Hire Date' })).toHaveCount(0);
});

test('R09: the department list, its details and the directory count staff by one rule', async ({
  page,
}) => {
  await desktop(page);
  await page.goto(app('/team/departments'));
  const named = (name: string) =>
    page.getByTestId('department-row').filter({ hasText: new RegExp(`^${name}$`) });
  const row = (name: string) => page.getByRole('row').filter({ has: named(name) });
  const counts = (name: string) => row(name).getByTestId('staff-counts');
  await expect(counts('Tax').getByText('2 active')).toBeVisible({ timeout: 60_000 });
  await expect(counts('Tax').getByText('4 total assigned')).toBeVisible();
  await expect(counts('Tax').getByText('1 invited, 1 locked')).toBeVisible();
  // The reviewer's case: an inactive account still holds Marketing, and the list says so.
  await expect(counts('Marketing').getByText('0 active')).toBeVisible();
  await expect(counts('Marketing').getByText('1 total assigned')).toBeVisible();
  await expect(counts('Marketing').getByText('1 inactive')).toBeVisible();
  await expect(page.getByTestId('staff-count-rule')).toContainText(
    'Total assigned counts everyone who holds the assignment',
  );

  await named('Marketing').click();
  const details = page.getByTestId('department-details');
  await expect(details).toContainText('Marketing');
  await expect(details.getByText('Active Staff', { exact: true })).toBeVisible();
  await expect(details.getByText('Total Assigned', { exact: true })).toBeVisible();
  await expect(page.getByTestId('department-active')).toHaveText('0');
  await expect(page.getByTestId('department-assigned')).toHaveText('1 total assigned (1 inactive)');

  // Manage Members lists who can be changed, and says why the total is larger.
  await page.getByRole('button', { name: 'Actions for Marketing', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Manage Members' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('department-members-inactive')).toContainText(
    '1 inactive staff member still holds this department',
  );
  await expect(dialog.getByLabel(/^Victor Lane/)).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Teams follow the same wording.
  await page.getByRole('link', { name: 'Teams', exact: true }).click();
  await expect(
    page
      .getByRole('row')
      .filter({ has: page.getByTestId('team-row') })
      .first(),
  ).toContainText(/\d+ active\s*\d+ total assigned/);
  await expect(page.getByTestId('staff-count-rule')).toBeVisible();

  // The Staff Directory, filtered to the department, shows the same two numbers and the person.
  await page.goto(app('/team/directory'));
  await page.getByLabel('Department').selectOption({ label: 'Marketing' });
  await expect(page.getByTestId('directory-department-counts')).toContainText(
    'Marketing: 0 active · 1 total assigned (1 inactive)',
    { timeout: 60_000 },
  );
  const victor = page.getByRole('row').filter({ hasText: 'Victor Lane' });
  await expect(victor).toContainText('Inactive');
  await expect(page.getByText('Showing 1 – 1 of 1 staff members')).toBeVisible();
  // Nobody there is active: the Active filter lists no one.
  await page.getByLabel('Status').selectOption('active');
  await expect(victor).toHaveCount(0);
});

test('R10: New Account Security says IP and country restrictions are not active', async ({
  page,
}) => {
  await desktop(page);
  await page.goto(app('/team/settings/security'));
  // Said before anything is chosen, not only once a list is picked.
  const notice = page.getByTestId('location-not-active');
  await expect(notice).toContainText('are not checked at sign-in', { timeout: 60_000 });
  await expect(notice).toContainText('do not protect an account today');
  await expect(page.getByLabel('Anywhere (recommended)')).toBeChecked();
  await expect(
    page.getByText('Location restrictions are not active yet.', { exact: false }).first(),
  ).toBeVisible();

  await page.getByLabel('Specific IP Addresses Only (not active yet)').check();
  await expect(page.getByTestId('location-saved-only')).toHaveText(
    'Saved only: new staff members can still sign in from anywhere.',
  );
  await page.getByLabel('Allowed IP addresses or networks *').fill('203.0.113.10');
  await save(page);
  // The Apply to Existing Accounts question follows a save; the list is kept either way.
  await expect(notice).toBeVisible();
  await page.goto(app('/team/settings'));
  await expect(page.getByTestId('settings-security')).toBeVisible({ timeout: 60_000 });
});

for (const width of [1440, 390]) {
  test(`R11: Manage Members gives focus back to the Actions button (${width} px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(app('/team/departments'));
    const actions = page.getByRole('button', { name: 'Actions for Tax', exact: true });
    await expect(actions).toBeVisible({ timeout: 60_000 });
    const dialog = page.getByRole('dialog');
    const open = async () => {
      await actions.click();
      await page.getByRole('menuitem', { name: 'Manage Members' }).click();
      await expect(dialog.getByTestId('department-members')).toBeVisible();
    };

    // Escape
    await open();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(actions).toBeFocused();

    // Cancel
    await open();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(actions).toBeFocused();

    // Opened by keyboard, closed with the dialog's own Close button.
    await actions.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.getByRole('menuitem', { name: 'Manage Members' }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog.getByTestId('department-members')).toBeVisible();
    await dialog.getByRole('button', { name: /close/i }).first().click();
    await expect(dialog).toHaveCount(0);
    await expect(actions).toBeFocused();

    // Save Members
    await open();
    await dialog.getByRole('button', { name: 'Save Members' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(actions).toBeFocused();
  });
}
