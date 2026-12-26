import { expect, test, type Page } from '@playwright/test';

// Clients Review 3 R03: a ZIP from another state, or one no US ZIP code has (00000), is refused on
// Add, Edit and the Edit's unsaved-changes Save; a matching ZIP keeps its leading zeros and ZIP+4.
// Mock mode as the Owner; synthetic data only (Jamie Sample lives in Atlanta, GA 30301).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/screenshots/nahid-clients-r03';

test.describe.configure({ timeout: 180_000 });

async function editJamie(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/clients'));
  await page.locator('main').getByRole('link', { name: 'Jamie Sample', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit details' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Edit details' }).click();
  return page.getByRole('dialog', { name: 'Edit Jamie Sample' });
}

test('R03 Add: a New York ZIP for an Atlanta address and 00000 are refused; the fixed ZIP+4 saves', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/clients?new=1'));
  const dialog = page.getByRole('dialog', { name: 'Add New Client' });
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  await dialog.getByLabel('Full name *').fill('Zip Refused (fake)');
  await dialog.getByLabel('Email *').fill('zip.refused@example.test');
  await dialog.getByLabel('Phone *').fill('(404) 555-0177');
  await dialog.getByLabel('Street address *').fill('3 Fake Way');
  await dialog.getByLabel('City *').fill('Atlanta');
  await dialog.getByLabel('State *').selectOption('GA');
  await dialog.getByLabel('ZIP code *').fill('10001');
  await dialog.getByRole('button', { name: 'Add Client' }).click();
  await expect(dialog).toContainText('ZIP code 10001 is usually in NY, not GA');
  await page.screenshot({ path: `${shots}/add-refused.png` });
  await dialog.getByLabel('ZIP code *').fill('00000');
  await dialog.getByRole('button', { name: 'Add Client' }).click();
  await expect(dialog).toContainText("We can't verify ZIP code 00000");
  await expect(dialog).toBeVisible();
  // Fixed: the ZIP+4 is kept as typed.
  await dialog.getByLabel('ZIP code *').fill('30301-1234');
  await dialog.getByRole('button', { name: 'Add Client' }).click();
  await expect(page.getByTestId('page-title')).toHaveText('Zip Refused (fake)', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('client-overview')).toContainText('30301-1234');
});

test('R03 Edit: Save changes and the unsaved-changes Save both refuse a wrong ZIP and keep the draft', async ({
  page,
}) => {
  const dialog = await editJamie(page);
  await dialog.getByLabel('ZIP code *').fill('10001');
  // Said while typing, before any save.
  await expect(dialog.getByTestId('zip-warning')).toHaveText(/usually in NY, not GA/);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toContainText('ZIP code 10001 is usually in NY, not GA');
  await expect(dialog.getByLabel('ZIP code *')).toHaveValue('10001');
  await page.screenshot({ path: `${shots}/edit-refused.png` });

  // Closing asks first; its Save Changes is refused the same way, and the draft stays.
  await dialog.getByLabel('ZIP code *').fill('00000');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toContainText('You have unsaved changes');
  await dialog.getByRole('button', { name: 'Save Changes' }).click();
  await expect(dialog).toContainText("We can't verify ZIP code 00000");
  await expect(dialog.getByLabel('ZIP code *')).toHaveValue('00000');
  await page.screenshot({ path: `${shots}/unsaved-save-refused.png` });

  // A ZIP of the right state saves.
  await dialog.getByLabel('ZIP code *').fill('30303');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('client-overview')).toContainText('30303');
});
