import { expect, test, type Page } from '@playwright/test';

// Clients Review 3 (#84), PR 2: R07 More Filters takes several services (a client in any of
// them), kept in the address; R18 the bulk dialog previews what will change, what is already so
// and what is skipped, and the result counts them apart. Mock mode as the Owner (mocks/clients.ts:
// Bookkeeping is clients 2, 5 and 6; Tax Planning 1, 8 and 9). Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const id = (n: number) => `0199b6a1-0000-7000-8000-${String(n).padStart(12, '0')}`;
const shots = 'e2e/screenshots/nahid-clients-review-3-directory';

test.describe.configure({ timeout: 180_000 });

const names = (page: Page) => page.getByTestId('clients-table').getByTestId('client-link');

test('R07: More Filters takes several services; the list, chip and address keep them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/clients?limit=25'));
  await expect(names(page).first()).toBeVisible({ timeout: 60_000 });

  await page.getByRole('button', { name: /More Filters/ }).click();
  await page.getByRole('checkbox', { name: 'Bookkeeping', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Tax Planning', exact: true }).check();
  await expect(page.getByText('Clients enrolled in any of these')).toBeVisible();
  await page.mouse.move(5, 5);
  await page.screenshot({ path: `${shots}/r07-more-filters.png` });
  await page.getByRole('button', { name: 'Apply Filters' }).click();

  await expect(names(page)).toHaveCount(6);
  for (const name of ['Jamie Sample', 'Acme Widgets LLC (fake)', 'Northwind Bakery LLC (fake)']) {
    await expect(names(page).filter({ hasText: name })).toHaveCount(1);
  }
  await expect(names(page).filter({ hasText: 'Riley Example' })).toHaveCount(0);
  await expect(page.getByTestId('filter-chips')).toContainText(
    'Services: Bookkeeping, Tax Planning',
  );
  await expect(page.getByLabel('Service', { exact: true })).toHaveValue('several');
  await expect(page).toHaveURL(/services=/);
  await page.screenshot({ path: `${shots}/r07-list.png` });

  // The address brings the same list back.
  await page.reload();
  await expect(names(page)).toHaveCount(6, { timeout: 60_000 });

  // One service from the row's select replaces the several.
  await page.getByLabel('Service', { exact: true }).selectOption({ label: 'Bookkeeping' });
  await expect(names(page)).toHaveCount(3);
  await expect(page.getByText(/^Services: /)).toHaveCount(0);
});

test('R18: the bulk dialog previews will change, already so and skipped, and counts them apart', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/clients'));
  // Jamie Sample is Active; Acme Widgets is Pending Documents.
  for (const n of [1, 2]) {
    await page.getByRole('checkbox', { name: `Select row ${id(n)}` }).check({ timeout: 60_000 });
  }
  await page.getByRole('button', { name: 'Bulk Actions' }).click();
  await page.getByRole('menuitem', { name: 'Change Status' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change Status' });
  await dialog.getByLabel('New status').selectOption({ label: 'Active' });
  await expect(dialog.getByTestId('bulk-preview')).toHaveText('1 will change · 1 already so');
  await expect(dialog.getByText('Jamie Sample (already so)')).toBeVisible();
  await page.mouse.move(5, 5);
  await page.screenshot({ path: `${shots}/r18-preview.png` });
  await dialog.getByRole('button', { name: 'Change Status' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('1 client updated. 1 already so.')).toBeVisible();

  // Sent again with nothing to change: the dialog says so and won't send.
  await page.getByRole('checkbox', { name: `Select row ${id(2)}` }).check();
  await page.getByRole('button', { name: 'Bulk Actions' }).click();
  await page.getByRole('menuitem', { name: 'Change Status' }).click();
  await dialog.getByLabel('New status').selectOption({ label: 'Active' });
  await expect(dialog.getByTestId('bulk-preview')).toHaveText('1 already so');
  await expect(dialog.getByRole('button', { name: 'Change Status' })).toBeDisabled();
});
