import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// Issue #67, Services & Pricing Review 3. Mock data is synthetic; all examples stay local.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const firstPackage = '/services-pricing/packages/0199c0e0-0f00-7000-8000-000000000001';
test.use({ viewport: { width: 1440, height: 1000 } });

test('R8/R11: package readiness explains the client action; preview keeps staff notes private', async ({
  page,
}) => {
  await page.goto(app(`${firstPackage}/edit`));
  const readiness = page.getByTestId('package-readiness');
  await expect(readiness).toContainText('Ready to Publish?', { timeout: 60_000 });
  await expect(readiness).toContainText('Display on Website/Portal');
  await expect(page.getByTestId('package-cta-summary')).toContainText('Ask About This Package');
  await expect(readiness.getByRole('link', { name: 'Settings > Client Portal' })).toHaveAttribute(
    'href',
    '/settings/portal',
  );

  const preview = page.getByTestId('package-client-preview');
  await expect(preview).toContainText('Small Business Tax Bundle');
  await expect(preview).not.toContainText('Targeted for new business clients.');
  await expect(page.getByRole('button', { name: 'Preview as Client' })).toBeVisible();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.getByTestId('package-save')).toBeVisible();
});

test('R8/R11: an active but hidden package says where clients see it and links to the setting that is off', async ({
  page,
}) => {
  await page.goto(app(`${firstPackage}/edit`));
  await expect(page.getByTestId('package-readiness')).toBeVisible({ timeout: 60_000 });
  const state = page.getByTestId('package-state');
  const visible = page.getByRole('switch', { name: 'Visible to Clients' });
  const live = 'Live: clients can open its page from your client portal and its public link.';
  await expect(state).toHaveText(live);

  // Lead's Dec 16 follow-up: the line says where clients see it now (the saved settings); a
  // toggle changed here applies after Save, and the line says so.
  await visible.click();
  await expect(state).toHaveText(`${live} Your changes to Package Settings apply after you save.`);
  await expect(
    page.getByTestId('package-readiness').getByRole('link', { name: 'Visible to Clients' }),
  ).toHaveCount(1);

  await page.getByTestId('package-save').click();
  await expect(page).toHaveURL(/\/packages\/[0-9a-f-]{36}$/);
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(state).toHaveText(
    "Active, but hidden: clients don't see it in your client portal or on its public link yet. Turn on Visible to Clients in Package Settings.",
    { timeout: 60_000 },
  );
  // Only the setting that is off is named and linked, in the state line and in the checklist.
  await expect(state.getByRole('link', { name: 'Display on Website/Portal' })).toHaveCount(0);
  await expect(
    page.getByTestId('package-readiness').getByRole('link', { name: 'Visible to Clients' }),
  ).toHaveCount(2);
  await state.getByRole('link', { name: 'Visible to Clients' }).click();
  await expect(visible).toBeFocused();
  await expect(page).toHaveURL(/\/edit$/);
});

test('R4: a recurring service in a package reads "per month" in the editor, its picker and the package page', async ({
  page,
}) => {
  const perMonth = /\$[\d,]+\.\d{2} per month/;
  await page.goto(app(`${firstPackage}/edit`));
  await expect(page.locator('tr', { hasText: 'Bookkeeping Services' })).toContainText(perMonth, {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Add Service' }).click();
  const picker = page.getByRole('dialog');
  await expect(picker.locator('li', { hasText: 'Payroll Services' })).toContainText(perMonth);
  await expect(picker).not.toContainText(/\/ ?month/);

  await page.goto(app(firstPackage));
  await expect(page.locator('tr', { hasText: 'Bookkeeping Services' })).toContainText(perMonth, {
    timeout: 60_000,
  });
});

test('R4 and Draft: the new-package builder reads a recurring price "per month" and says what Draft means', async ({
  page,
}) => {
  await page.goto(app('/services-pricing/packages/new'));
  // Lead's Dec 16 spec gaps: the new-package builder for R4, and the Draft wording.
  await expect(page.getByTestId('package-state')).toHaveText(
    "Draft: only your team sees it. Clients can't find or book it yet. Save & Activate once the first three are done.",
    { timeout: 60_000 },
  );
  const perMonth = /\$[\d,]+\.\d{2} per month/;
  await page.getByRole('button', { name: 'Add Service' }).click();
  const picker = page.getByRole('dialog', { name: 'Add services' });
  await expect(picker.getByText(perMonth).first()).toBeVisible();
  await picker.getByRole('button', { name: 'Add Bookkeeping Services' }).click();
  await picker.getByRole('button', { name: 'Done' }).click();
  const row = page
    .getByTestId('selected-package-service')
    .filter({ hasText: 'Bookkeeping Services' });
  await expect(row).toContainText(perMonth);
  await expect(row).not.toContainText(/\/ ?month/);
});

test('Y2/R12: a used service cannot be deleted; archive shows packages, appointments and automations', async ({
  page,
}) => {
  await page.goto(app('/services-pricing'));
  const row = page.locator('tr', { hasText: 'Bookkeeping Services' });
  await row.getByRole('button', { name: 'Actions for Bookkeeping Services' }).click();
  const remove = page.getByRole('menuitem', { name: 'Delete' });
  await expect(remove).toBeDisabled();
  await expect(remove).toContainText('This service has been used before. Deactivate it instead.');

  await row.getByRole('button', { name: 'Actions for Bookkeeping Services' }).click();
  await row.getByRole('button', { name: 'Actions for Bookkeeping Services' }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  const dialog = page.getByRole('dialog', { name: 'Archive Bookkeeping Services?' });
  const impact = dialog.getByTestId('service-change-impact');
  await expect(impact).toContainText('Small Business Tax Bundle');
  await expect(impact).toContainText('upcoming appointments are scheduled with it');
  await expect(impact).toContainText('Quarterly Review');
  await expect(impact).toContainText('Quarterly Review Follow-up');
  // Lead's Dec 16 spec gap: one automation reads in the singular.
  await expect(impact).toContainText('1 automation references it.');
  await expect(impact).toContainText(/EST|EDT/);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('Active');
});

test('R12: package deactivation lists included services and confirms before changing status', async ({
  page,
}) => {
  await page.goto(app(firstPackage));
  await page.getByRole('button', { name: 'Deactivate' }).click();
  const dialog = page.getByRole('dialog', { name: /^Deactivate Small Business Tax Bundle\?/ });
  const impact = dialog.getByTestId('package-change-impact');
  await expect(impact).toContainText('Bookkeeping Services');
  await expect(impact).toContainText('No booking type is attached');
  await expect(impact).toContainText('No automations reference this package directly');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Deactivate' })).toBeVisible();
});

test('R12: a package with a Booking type names its one upcoming booking in the singular', async ({
  page,
}) => {
  await page.goto(app(`${firstPackage}/edit`));
  const select = page.getByTestId('package-booking-type');
  await expect(select.getByRole('option', { name: 'Tax consultation' })).toBeAttached({
    timeout: 60_000,
  });
  await select.selectOption({ label: 'Tax consultation' });
  await page.getByTestId('package-save').click();
  await expect(page).toHaveURL(app(firstPackage));

  await page.getByRole('button', { name: 'Deactivate' }).click();
  const dialog = page.getByRole('dialog', { name: /^Deactivate Small Business Tax Bundle\?/ });
  const impact = dialog.getByTestId('package-change-impact');
  await expect(impact).toContainText(
    '1 upcoming appointment uses the Tax consultation booking type; it stays scheduled.',
  );
  await expect(impact).toContainText(/Upcoming appointment times:.*(EST|EDT)/);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Deactivate' })).toBeVisible();
});

test('Q2: promotion dates save exact firm-zone times, show the zone, and survive reactivation', async ({
  page,
}) => {
  await page.goto(app('/services-pricing/promotions'));
  await page.getByRole('button', { name: 'Create Promotion' }).first().click();
  let dialog = page.getByRole('dialog', { name: 'Create Promotion' });
  const start = dialog.getByLabel('Starts on (date and time, optional)');
  const end = dialog.getByLabel('Ends on (date and time, optional)');
  await expect(start).toHaveAttribute('type', 'datetime-local');
  await expect(end).toHaveAttribute('type', 'datetime-local');
  await expect(dialog).toContainText('Dates and times use the firm time zone (America/New_York)');
  await dialog.getByLabel('Promotion name').fill('Review 3 Time Window (fake)');
  await dialog.getByLabel('Percent off').fill('10');
  await start.fill('2030-01-15T10:30');
  await end.fill('2030-01-15T11:45');
  await dialog.getByRole('button', { name: 'Save & Activate' }).click();
  await expect(dialog).toBeHidden();

  const row = page.locator('tr', { hasText: 'Review 3 Time Window (fake)' });
  const validRange = row.getByTestId('promotion-valid-range');
  await expect(validRange.getByTestId('promotion-valid-start')).toHaveText(
    'Jan 15, 2030, 10:30 AM EST',
  );
  // Q2/Y4 (dev check Dec 15): a same-day window names the date on both ends too.
  await expect(validRange.getByTestId('promotion-valid-end')).toHaveText(
    'to Jan 15, 2030, 11:45 AM EST',
  );
  await expect(row).toContainText('Scheduled');
  await expect(row).toContainText(/EST|EDT/);

  await row.getByRole('button', { name: 'End Review 3 Time Window (fake)' }).click();
  await expect(row).toContainText('Inactive');
  await row.getByRole('button', { name: 'Edit Review 3 Time Window (fake)' }).click();
  dialog = page.getByRole('dialog', { name: 'Edit Promotion' });
  await expect(dialog.getByLabel('Starts on (date and time, optional)')).toHaveValue(
    '2030-01-15T10:30',
  );
  await expect(dialog.getByLabel('Ends on (date and time, optional)')).toHaveValue(
    '2030-01-15T11:45',
  );
  await dialog.getByRole('button', { name: 'Save & Activate' }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('Scheduled');
});

test('Owner CSV export contains the filtered active and inactive catalog rows', async ({
  page,
}) => {
  await page.goto(app('/services-pricing'));
  const [activeDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV' }).click(),
  ]);
  const activePath = await activeDownload.path();
  if (!activePath) throw new Error('Active services export did not produce a file.');
  const activeLines = (await readFile(activePath, 'utf8')).trim().split(/\r?\n/);
  expect(activeLines[0]?.replace(/^\uFEFF/, '')).toBe(
    '"Name","Category","Price","Pricing Type","Billing Frequency","Status"',
  );
  expect(activeLines).toContain(
    '"Bookkeeping Services","Bookkeeping","$199.00","Recurring","month","Active"',
  );
  expect(activeLines.length).toBe(11);

  await page.goto(app('/services-pricing/inactive'));
  const [inactiveDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV' }).click(),
  ]);
  const inactivePath = await inactiveDownload.path();
  if (!inactivePath) throw new Error('Inactive services export did not produce a file.');
  const inactiveLines = (await readFile(inactivePath, 'utf8')).trim().split(/\r?\n/);
  expect(inactiveLines[0]?.replace(/^\uFEFF/, '')).toBe(activeLines[0]?.replace(/^\uFEFF/, ''));
  expect(inactiveLines).toContain(
    '"Amended Returns","Tax Preparation","$75.00","Fixed Price","","Inactive"',
  );
  expect(inactiveLines).toContain(
    '"Custom Consulting","Advisory","Quote required","Custom Quote","","Inactive"',
  );
  expect(inactiveLines.length).toBe(3);
});
