import { expect, type Page, test } from '@playwright/test';

// R3-R08: categories that hold templates are renamed, reordered and merged without losing a
// template or a count, and a bulk action changes only the rows chosen. Mock API, synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
test.use({ viewport: { width: 1440, height: 1000 } });

const CLIENT = 'Email / Client Communication';
const WELCOME = [
  'New Client Welcome Email',
  'Existing Client Welcome Back',
  'Missing Documents Follow-Up',
  'Document Received Confirmation',
  'General Client Follow-Up',
  'Client Portal Invitation',
];

async function openCategories(page: Page) {
  await page.goto(app('/templates/library/email'));
  await page.getByRole('button', { name: 'Add New Category' }).click();
  const dialog = page.getByTestId('categories-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}
const row = (dialog: ReturnType<Page['getByTestId']>, name: string) =>
  dialog.getByRole('listitem').filter({ hasText: name }).first();

test('R3-R08: rename, reorder and merge keep every template and the counts', async ({ page }) => {
  const dialog = await openCategories(page);
  await expect(row(dialog, CLIENT)).toContainText('(6)');
  const taxCount = Number(
    (await row(dialog, 'Tax Season').innerText()).match(/\((\d+)\)/)?.[1] ?? 'NaN',
  );
  expect(taxCount).toBeGreaterThan(0);

  // Rename: the same six, under the new name.
  await row(dialog, CLIENT).getByRole('button', { name: 'Rename' }).click();
  await dialog.getByLabel('Category name').fill('Client Emails (test)');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(row(dialog, 'Client Emails (test)')).toContainText('(6)');

  // Reorder: it moves, the counts do not.
  const names = async () =>
    (await dialog.getByRole('listitem').allInnerTexts()).map((t) => t.split(' (')[0]!.trim());
  const before = await names();
  await dialog.getByRole('button', { name: 'Move Client Emails (test) down' }).click();
  await expect.poll(names).not.toEqual(before);
  await expect(row(dialog, 'Client Emails (test)')).toContainText('(6)');

  // Merge into Tax Season: six more there, none lost.
  await row(dialog, 'Client Emails (test)').getByRole('button', { name: 'Merge' }).click();
  await dialog.getByLabel('Merge Client Emails (test) into').selectOption({ label: 'Tax Season' });
  await row(dialog, 'Client Emails (test)')
    .getByRole('button', { name: 'Merge', exact: true })
    .last()
    .click();
  await expect(row(dialog, 'Tax Season')).toContainText(`(${taxCount + 6})`);
  await page.keyboard.press('Escape');

  await page
    .getByTestId('category-sidebar')
    .getByRole('button', { name: /Tax Season/ })
    .click();
  const table = page.getByTestId('library-table');
  for (const name of WELCOME) await expect(table).toContainText(name);
});

test('R3-R08: bulk archive changes only the rows chosen', async ({ page }) => {
  await page.goto(app('/templates/library/email'));
  await page
    .getByTestId('category-sidebar')
    .getByRole('button', { name: new RegExp(CLIENT.replace('/', '\\/')) })
    .click();
  const table = page.getByTestId('library-table');
  await expect(table.getByTestId('template-link')).toHaveCount(6);
  for (const name of [WELCOME[1]!, WELCOME[4]!]) {
    await table.getByRole('row').filter({ hasText: name }).getByRole('checkbox').check();
  }
  await page.getByRole('button', { name: 'Archive' }).first().click();
  const confirm = page.getByTestId('bulk-archive');
  await expect(confirm).toBeVisible();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Archive/ })
    .last()
    .click();
  await expect(table.getByTestId('template-link')).toHaveCount(4);
  for (const name of [WELCOME[0]!, WELCOME[2]!, WELCOME[3]!, WELCOME[5]!]) {
    await expect(table).toContainText(name);
  }
  await expect(table).not.toContainText(WELCOME[1]!);
  await expect(table).not.toContainText(WELCOME[4]!);
});
