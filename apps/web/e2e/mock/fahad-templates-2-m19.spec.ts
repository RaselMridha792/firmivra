import { expect, type Page, test } from '@playwright/test';

// Templates M19: Staff Management's Templates cells decide what the library offers. A member whose
// grid gives Templates view only (a Manager or Tax Preparer by default) previews, uses and
// favorites templates but is offered no Create, Import, Edit, Duplicate, Share or Archive; with
// no Templates view the library says it cannot open. The mock signs in as the Owner, so the grants
// are given exactly through sessionStorage `fv-mock-grants` (lib/mock.ts), and the templates mock
// answers 403 as the API does. Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const ROW = 'Tax Season Reminder (2026)';

test.describe.configure({ timeout: 120_000 });

const grants = (page: Page, value: Record<string, string[]>) =>
  page.addInitScript(
    (v) => window.sessionStorage.setItem('fv-mock-grants', v),
    JSON.stringify(value),
  );

async function openLibrary(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/templates'));
  await expect(page.getByTestId('tools')).toBeVisible({ timeout: 60_000 });
}

test('M19: Templates create and edit offer the full library', async ({ page }) => {
  await grants(page, { TEMPLATES: ['VIEW', 'CREATE', 'EDIT'] });
  await openLibrary(page);
  await expect(page.getByRole('link', { name: 'Create Email Template' }).first()).toBeVisible();
  await expect(page.getByTestId('tools')).toContainText('Import Template');
  await page.getByRole('button', { name: `Actions for ${ROW}` }).click();
  for (const name of ['Edit', 'Duplicate', 'Share', 'Archive', 'Preview']) {
    await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
  }
});

test('M19: Templates view only uses and favorites templates, and is offered no change', async ({
  page,
}) => {
  await grants(page, { TEMPLATES: ['VIEW'], MESSAGES: ['VIEW', 'CREATE'] });
  await openLibrary(page);
  await expect(page.getByTestId('tools')).toContainText('Merge Fields');
  await expect(page.getByTestId('tools')).not.toContainText('Import Template');
  await expect(page.getByRole('link', { name: 'Create Email Template' })).toHaveCount(0);

  await page.getByRole('button', { name: `Actions for ${ROW}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Preview', exact: true })).toBeVisible();
  for (const name of ['Edit', 'Duplicate', 'Share', 'Archive']) {
    await expect(page.getByRole('menuitem', { name, exact: true })).toHaveCount(0);
  }
  // A favorite is the member's own mark: allowed with view.
  await page.getByRole('menuitem', { name: 'Add to Favorites' }).click();
  await page.getByRole('button', { name: `Actions for ${ROW}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Remove Favorite' })).toBeVisible();
  // Use: the preview renders the words (the API's preview needs Templates view only).
  await page.getByRole('menuitem', { name: 'Preview', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);

  // Where the member writes, the composer offers the templates they may see.
  await page.goto(app('/messages/new'));
  const picker = page.getByRole('combobox', { name: 'Message Template' });
  await expect(picker).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => picker.locator('option').count(), { timeout: 30_000 }).toBeGreaterThan(1);
});

test('M19: without Templates view the library does not open', async ({ page }) => {
  await grants(page, { TEMPLATES: [] });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/templates'));
  await expect(page.getByText(/not permitted|permission|access/i).first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole('button', { name: `Actions for ${ROW}` })).toHaveCount(0);
});
