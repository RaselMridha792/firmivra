import { expect, type Page, test } from '@playwright/test';

// FS-007 / FS-N07: the three approved field types in the palette and their rules (Title is the
// signer's own entry, Timestamp is server-filled in the firm's zone, Preparer image is staff-only).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const JAMIE = '0199b6a1-0000-7000-8000-000000000001';

async function draft(page: Page) {
  await page.goto(app(`/firm-sign/new?clientId=${JAMIE}`));
  await page.getByLabel('Document name').fill('Synthetic Field Types Draft');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/prepare$/);
  await page.getByLabel('File', { exact: true }).selectOption({ label: 'W-2_2025.pdf' });
  await page.getByRole('button', { name: 'Add file' }).click();
  await page.getByRole('link', { name: 'Next: Recipients' }).click();
  await page.getByRole('button', { name: 'Add a signer' }).click();
  const row = page.getByTestId('recipient-row').first();
  await row.getByLabel('Name').fill('Pat Example');
  await row.getByLabel('Email').fill('pat@example.com');
  await page.getByRole('button', { name: 'Save recipients' }).click();
  await page.getByRole('link', { name: 'Next: Fields' }).click();
}

test('FS-007/FS-N07: Title, Timestamp and Preparer image are in the palette with their rules', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await draft(page);
  const palette = page.getByRole('group', { name: 'Add a field' });
  for (const name of ['Signer title', 'Signing timestamp', 'Preparer image']) {
    await expect(palette.getByRole('button', { name })).toBeVisible();
  }
  await palette.getByRole('button', { name: 'Signer title' }).click();
  await expect(page.getByTestId('field-panel')).toContainText('Signer title');
  await expect(page.getByTestId('field-box')).toHaveCount(1);

  await palette.getByRole('button', { name: 'Signing timestamp' }).click();
  await expect(page.getByTestId('timestamp-note')).toContainText(
    'Filled by the server in the firm',
  );

  await palette.getByRole('button', { name: 'Preparer image' }).click();
  await expect(page.getByTestId('preparer-image-note')).toContainText('Placed by staff');
  await expect(page.getByTestId('field-panel').getByLabel('Filled in by')).toHaveValue('sender');
});
