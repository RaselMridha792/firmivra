// Payroll Review 3 Flow-N4: employer and firm modes. Payroll Settings chooses the mode; employer
// mode names each payroll company a legal employer; a legal employer's locations belong to it and
// its workers can be placed at one. Mock mode, Green Leaf Café.
import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/payroll`;
const GREEN = '0199c0f0-9c00-7000-8000-000000000001';

test('the mode is Firm until Payroll Settings chooses Employer; the list and the client say so', async ({
  page,
}) => {
  await page.goto(base);
  await expect(page.getByTestId('payroll-mode-line')).toContainText('Manage client payroll');
  await expect(page.getByRole('tab', { name: /^All Clients/ })).toBeVisible();

  await page.getByRole('button', { name: 'Payroll Settings' }).click();
  const dialog = page.getByRole('dialog');
  const mode = dialog.getByTestId('payroll-mode');
  await expect(
    mode.getByRole('radio', { name: /^Firm: payroll for client companies/ }),
  ).toBeChecked();
  await mode.getByRole('radio', { name: /^Employer: our own payroll across locations/ }).check();
  await dialog.getByRole('button', { name: 'Save Settings' }).click();
  await expect(dialog).toHaveCount(0);

  await expect(page.getByTestId('payroll-mode-line')).toContainText('Employer mode');
  await expect(page.getByRole('tab', { name: /^All Legal Employers/ })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: /Legal Employer/ }).first()).toBeVisible();
  await expect(page.getByText('Active Legal Employers')).toBeVisible();

  // The client page (opened in the same session) says it is a legal employer.
  await page.getByTestId('client-link').first().click();
  await expect(page.getByTestId('legal-employer-badge')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Legal Employers' })).toBeVisible();
  await page.getByRole('tab', { name: 'Locations' }).click();
  await expect(page.getByTestId('locations-rule')).toContainText('not a separate employer');
});

test("a legal employer's locations: add, refuse a second with the same name, place a worker, archive", async ({
  page,
}) => {
  await page.goto(`${base}/clients/${GREEN}`);
  await page.getByRole('tab', { name: 'Locations' }).click();
  const tab = page.getByTestId('tab-locations');
  await expect(tab.getByText('No locations yet')).toBeVisible();

  const add = async (name: string, state: string, city = '') => {
    await tab.getByRole('button', { name: 'Add Location' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/Location name/).fill(name);
    await dialog.getByLabel(/^State/).fill(state);
    if (city) await dialog.getByLabel('City').fill(city);
    await dialog.getByRole('button', { name: 'Add Location' }).click();
    return dialog;
  };
  await add('Main Office', 'tx', 'Austin');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const row = tab.getByRole('row', { name: /Main Office/ });
  await expect(row).toContainText('TX');
  await expect(row).toContainText('Austin');
  await expect(row).toContainText('Open');

  // One open location per name.
  const again = await add('main office', 'TX');
  await expect(again.getByRole('alert')).toBeVisible();
  await again.getByRole('button', { name: 'Cancel' }).click();

  // A worker is placed at the location; the workers table shows where.
  await page.getByRole('tab', { name: 'Employees' }).click();
  await page.getByRole('button', { name: 'Add Employee' }).click();
  const worker = page.getByRole('dialog');
  await worker.getByLabel(/^Name/).fill('Lee Located');
  await worker.getByLabel('Work location').selectOption({ label: 'Main Office (Austin, TX)' });
  await worker.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const employees = page.getByTestId('tab-employees');
  await expect(employees.getByRole('columnheader', { name: 'Location' })).toBeVisible();
  await expect(employees.getByRole('row', { name: /Lee Located/ })).toContainText(
    'Main Office (TX)',
  );

  // Archived, never deleted.
  await page.getByRole('tab', { name: 'Locations' }).click();
  await expect(tab.getByRole('row', { name: /Main Office/ })).toContainText('1');
  await tab.getByRole('button', { name: 'Archive Main Office' }).click();
  await expect(tab.getByRole('row', { name: /Main Office/ })).toContainText('Archived');
  await expect(tab.getByRole('button', { name: 'Archive Main Office' })).toHaveCount(0);
});
