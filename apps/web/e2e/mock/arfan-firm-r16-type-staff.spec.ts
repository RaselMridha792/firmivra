import { expect, test } from '@playwright/test';

// Client Portal Review 3, R16: a firm chooses which staff clients can book for an appointment
// type; with no one chosen, any active staff member. Mock mode, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/mock/arfan-screenshots/client-portal';

test('R16: Edit assigns staff to a type, and the list says who clients can book', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/calendar/types'));
  const list = page.getByTestId('types-list');
  const row = list.getByRole('row').filter({ hasText: 'Bookkeeping review' });
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(row).not.toContainText('Yes, with');

  const open = async () => {
    await row.getByRole('button', { name: /^Actions for / }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
  };
  const edit = page.getByRole('dialog', { name: 'Edit Bookkeeping review' });
  const staff = edit.getByRole('group', { name: 'Assigned staff' });
  const sam = staff.getByRole('checkbox', { name: 'Sam Staff' });
  const owner = staff.getByRole('checkbox', { name: 'Mock User' });
  const save = edit.getByRole('button', { name: 'Save Changes' });

  await open();
  await expect(sam).not.toBeChecked();
  await expect(owner).not.toBeChecked();
  await expect(staff).toContainText('No one chosen: clients can book any active staff member.');
  await sam.check();
  await expect(staff).toContainText('Clients see and book only the free times of the staff');
  await page.screenshot({ path: `${shots}/r16-type-staff.png` });

  // Closing with the choice unsaved asks first.
  await edit.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('type-modal-discard')).toBeVisible();
  await page.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(sam).toBeChecked();
  await save.click();
  await expect(edit).toHaveCount(0);
  await expect(row).toContainText('Yes, with Sam Staff');
  await page.screenshot({ path: `${shots}/r16-type-staff-list.png` });

  await open();
  await expect(sam).toBeChecked();
  await owner.check();
  await save.click();
  await expect(row).toContainText('Yes, with 2 staff');

  // Phone width: the form still fits.
  await page.setViewportSize({ width: 390, height: 844 });
  await open();
  await sam.uncheck();
  await owner.uncheck();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  await save.click();
  await expect(row).not.toContainText('Yes, with');
});
