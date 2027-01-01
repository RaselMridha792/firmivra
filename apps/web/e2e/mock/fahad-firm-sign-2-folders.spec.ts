import { expect, type Page, test } from '@playwright/test';

// FS-R35: Firm Sign folders (one flat set each for templates, drafts and signed files): create,
// find by name, both sorts, rename, move in and out, filter a list by folder, delete only when
// empty. Synthetic names only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

async function createFolder(page: Page, name: string) {
  const dialog = page.getByRole('dialog', { name: 'Manage folders' });
  await dialog.getByLabel('New folder name').fill(name);
  await dialog.getByRole('button', { name: 'Create folder' }).click();
  await expect(dialog.getByTestId('folder-row').filter({ hasText: name })).toBeVisible();
}

test('FS-R35: template folders are created, found, sorted, renamed, used and deleted', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(app('/firm-sign/templates'));
  await expect(page.getByTestId('page-title')).toHaveText('Signing templates');

  await page.getByRole('button', { name: 'Manage folders' }).click();
  const dialog = page.getByRole('dialog', { name: 'Manage folders' });
  await createFolder(page, 'Synthetic Letters');
  await createFolder(page, 'alpha synthetic forms');
  // Names are unique per kind, whatever the case.
  await dialog.getByLabel('New folder name').fill('synthetic letters');
  await dialog.getByRole('button', { name: 'Create folder' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Another folder here already has this name.');
  await dialog.getByLabel('New folder name').fill('');

  const rows = dialog.getByTestId('folder-row');
  await expect(rows.first()).toContainText('alpha synthetic forms');
  await dialog.getByLabel('Sort folders').selectOption({ label: 'Name Z–A' });
  await expect(rows.first()).toContainText('Synthetic Letters');
  await dialog.getByLabel('Find a folder').fill('alpha');
  await expect(rows).toHaveCount(1);
  await dialog.getByLabel('Find a folder').fill('');
  await expect(rows).toHaveCount(2);

  await dialog.getByRole('button', { name: 'Rename Synthetic Letters' }).click();
  await dialog.getByLabel('New name for Synthetic Letters').fill('Synthetic Engagements');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(rows.filter({ hasText: 'Synthetic Engagements' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();

  // Move a template in, then filter the list by its folder.
  const table = page.getByRole('table', { name: 'Signing templates' });
  await table
    .getByLabel('Folder for Tax Engagement Letter')
    .selectOption({ label: 'Synthetic Engagements' });
  await expect(page.getByLabel('Folder', { exact: true })).toContainText(
    'Synthetic Engagements (1)',
  );
  await page
    .getByLabel('Folder', { exact: true })
    .selectOption({ label: 'Synthetic Engagements (1)' });
  await expect(table.getByRole('link')).toHaveText(['Tax Engagement Letter']);
  await page.getByLabel('Folder', { exact: true }).selectOption({ label: 'Not in a folder' });
  await expect(table.getByRole('link', { name: 'Tax Engagement Letter' })).toHaveCount(0);
  await page.getByLabel('Folder', { exact: true }).selectOption({ label: 'All folders' });

  // Both sorts on the list.
  await page.getByLabel('Sort by').selectOption({ label: 'Name A–Z' });
  await expect(table.getByRole('link').first()).toHaveText('Bookkeeping Services Agreement');
  await page.getByLabel('Sort by').selectOption({ label: 'Name Z–A' });
  await expect(table.getByRole('link').first()).toHaveText('Tax Engagement Letter');

  // A folder with a template in it is kept; once empty it can go.
  await page.getByRole('button', { name: 'Manage folders' }).click();
  await dialog.getByRole('button', { name: 'Delete Synthetic Engagements' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Move everything out of this folder before deleting it.',
  );
  await dialog.getByRole('button', { name: 'Done' }).click();
  await table
    .getByLabel('Folder for Tax Engagement Letter')
    .selectOption({ label: 'Not in a folder' });
  await page.getByRole('button', { name: 'Manage folders' }).click();
  await dialog.getByRole('button', { name: 'Delete Synthetic Engagements' }).click();
  await expect(rows.filter({ hasText: 'Synthetic Engagements' })).toHaveCount(0);
});

test('FS-R35: a draft goes into a Drafts folder, the list filters by it, and it stays after a reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(app('/firm-sign/requests?status=DRAFT'));
  await expect(page.getByTestId('folder-bar-DRAFT')).toBeVisible();
  await page.getByRole('button', { name: 'Manage folders' }).click();
  await createFolder(page, 'Synthetic Drafts');
  await page
    .getByRole('dialog', { name: 'Manage folders' })
    .getByRole('button', { name: 'Done' })
    .click();

  const table = page.getByRole('table', { name: 'Signature requests' });
  const first = table.getByRole('row').nth(1);
  const title = (await first.getByRole('link').first().textContent())?.trim() ?? '';
  await table.getByLabel(`Folder for ${title}`).selectOption({ label: 'Synthetic Drafts' });
  await page.getByLabel('Folder', { exact: true }).selectOption({ label: 'Synthetic Drafts (1)' });
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table.getByRole('row').nth(1)).toContainText(title);

  await page.reload();
  await expect(page.getByLabel('Folder', { exact: true })).toHaveValue(/[0-9a-f-]{36}/);
  await expect(table.getByRole('row').nth(1)).toContainText(title);

  // Other statuses show no folders: only drafts and signed files are filed.
  // A draft waiting for approval has the same folders.
  await page.getByLabel('Status').selectOption({ value: 'NEEDS_APPROVAL' });
  await expect(page.getByTestId('folder-bar-DRAFT')).toBeVisible();
  await page.getByLabel('Status').selectOption({ label: 'Completed' });
  await expect(page.getByTestId('folder-bar-SIGNED')).toBeVisible();
  await page.getByLabel('Status').selectOption({ value: '' });
  await expect(page.getByTestId('folder-bar-DRAFT')).toHaveCount(0);
  await expect(page.getByTestId('folder-bar-SIGNED')).toHaveCount(0);
});
