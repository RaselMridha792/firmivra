import { expect, test, type Page } from '@playwright/test';

// Clients Review 3 R03 (city, the lead's answer of Dec 26): with the bundled ZIP code list
// (GeoNames, CC BY 4.0), a city other than the ZIP's listed place asks to Use the listed city or
// Keep the typed one, on Add, Edit and the Edit's unsaved-changes Save (a list that can't load is
// covered by src/lib/zip-book.test.ts: in the dev build a failed chunk reloads the page). Mock mode as the Owner; synthetic people only (Jamie
// Sample lives in Atlanta, GA 30301); the ZIPs and cities are public postal data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/screenshots/nahid-clients-r03-city';
const asked =
  'ZIP code 30301 is listed for Atlanta, GA, not Decatur. Use Atlanta, or confirm Decatur is right for this address.';

test.describe.configure({ timeout: 180_000 });

async function addForm(page: Page, name: string, email: string) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/clients?new=1'));
  const dialog = page.getByRole('dialog', { name: 'Add New Client' });
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  await dialog.getByLabel('Full name *').fill(name);
  await dialog.getByLabel('Email *').fill(email);
  await dialog.getByLabel('Phone *').fill('(404) 555-0178');
  await dialog.getByLabel('Street address *').fill('4 Fake Way');
  await dialog.getByLabel('City *').fill('Decatur');
  await dialog.getByLabel('State *').selectOption('GA');
  await dialog.getByLabel('ZIP code *').fill('30301');
  return dialog;
}

test('R03 Add: a city other than the ZIP’s asks first; Use fills it, Keep saves the typed one', async ({
  page,
}) => {
  const dialog = await addForm(page, 'Zip City Kept (fake)', 'zip.city.kept@example.test');
  const check = dialog.getByTestId('zip-city-check');
  await expect(check).toContainText(asked, { timeout: 30_000 });
  // Add Client waits for an answer: the dialog stays, the draft with it.
  await dialog.getByRole('button', { name: 'Add Client' }).click();
  await expect(dialog).toBeVisible();
  await expect(check).toBeVisible();
  await expect(dialog.getByLabel('City *')).toHaveValue('Decatur');
  await check.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/add-asks.png` });

  // Use Atlanta fills the listed city and the question goes.
  await check.getByRole('button', { name: 'Use Atlanta' }).click();
  await expect(dialog.getByLabel('City *')).toHaveValue('Atlanta');
  await expect(check).toBeHidden();

  // Back to Decatur and Keep it: saved as typed.
  await dialog.getByLabel('City *').fill('Decatur');
  await check.getByRole('button', { name: 'Keep Decatur' }).click();
  await expect(dialog.getByTestId('zip-city-kept')).toHaveText(
    'You kept Decatur for this ZIP code (listed as Atlanta).',
  );
  await page.screenshot({ path: `${shots}/add-kept.png` });
  await dialog.getByRole('button', { name: 'Add Client' }).click();
  await expect(page.getByTestId('page-title')).toHaveText('Zip City Kept (fake)', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('client-overview')).toContainText('Decatur');
});

test('R03 Edit: Save changes and the unsaved-changes Save ask about the city; Keep saves it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/clients'));
  await page.locator('main').getByRole('link', { name: 'Jamie Sample', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit details' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Edit details' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Jamie Sample' });
  // Nothing is asked while the address is as saved.
  await expect(dialog.getByLabel('City *')).toHaveValue('Atlanta');
  await expect(dialog.getByTestId('zip-city-check')).toBeHidden();

  await dialog.getByLabel('City *').fill('Decatur');
  const check = dialog.getByTestId('zip-city-check');
  await expect(check).toContainText(asked, { timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(check).toBeVisible();
  await expect(dialog.getByLabel('City *')).toHaveValue('Decatur');

  // Closing asks first; its Save Changes waits for the same answer, and the draft stays.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toContainText('You have unsaved changes');
  await dialog.getByRole('button', { name: 'Save Changes' }).click();
  await expect(check).toBeVisible();
  await expect(dialog.getByLabel('City *')).toHaveValue('Decatur');
  await check.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/edit-asks.png` });

  await check.getByRole('button', { name: 'Keep Decatur' }).click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('client-overview')).toContainText('Decatur');
});
