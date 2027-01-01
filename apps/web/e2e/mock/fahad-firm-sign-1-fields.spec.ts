import { expect, type Page, test } from '@playwright/test';
import { shoot } from './firm-sign-shots';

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

test('FS-N07: the sidebar Remove saves at once and stays removed after a reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await draft(page);
  const palette = page.getByRole('group', { name: 'Add a field' });
  await palette.getByRole('button', { name: 'Signature' }).click();
  await palette.getByRole('button', { name: 'Checkbox' }).click();
  await page.getByRole('button', { name: 'Save fields' }).click();
  await expect(page.getByRole('link', { name: 'Next: Settings' })).toBeVisible();
  await expect(page.getByTestId('field-box')).toHaveCount(2);

  // Select the checkbox and remove it from the sidebar: no Save fields needed.
  await page.getByTestId('field-box').nth(1).click();
  await page.getByTestId('field-panel').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByTestId('field-box')).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Next: Settings' })).toBeVisible();
  // The removal is saved when the button no longer says "Saving…".
  await expect(page.getByRole('button', { name: 'Save fields' })).toBeVisible();

  await page.reload();
  await expect(page.getByTestId('field-box')).toHaveCount(1);
});

/** A blue ring, see-through around it: a fake seal, 120 by 60. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAHgAAAA8CAYAAACtrX6oAAABCklEQVR42u3cQQrCQBAEwJx9k0/0z/oGFTI73TXgNZCuNBFx57qMOW0ez9d76iP9EEjwxZjQi1GrsZtAq8CBBkLDC8VOCAn0UCjuN+hGvZaGswAanBHU0MygBucI9srNFOq52GNPGLLD8wYb3maw+6DhQoYbjQw3HBluDjLcNmS4ecja29JiuOEtBgwYMGCzGlikO5E1WIMBAzaAzQJgyEt/ydLi4Pb+9VSYHe2FXID77QUgn4vrbzutuJALcCEX4P5ycdBzsLcfXwF9L+zYITRkizJ2Pvisxh55CBz0khzt6CjIzJadkozsySrJwqY7Kw3tqrSU1LZZXzagggYLHChsqNBh5sFvy+oDYWkEZkG00ToAAAAASUVORK5CYII=';

test('FS-N07: a Preparer image takes a picture, shows it on the page, and the send waits for it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await draft(page);
  const palette = page.getByRole('group', { name: 'Add a field' });
  await palette.getByRole('button', { name: 'Signature' }).click();
  await palette.getByRole('button', { name: 'Preparer image' }).click();
  const panel = page.getByTestId('field-panel');
  // No typed value and no merge field: a picture, or nothing yet.
  await expect(panel.getByLabel('Fill with')).toHaveCount(0);
  await expect(panel.getByLabel('Value', { exact: true })).toHaveCount(0);
  await panel.getByLabel('Label (optional)').fill('Firm seal');
  await page.getByRole('button', { name: 'Save fields' }).click();
  await page.getByRole('link', { name: 'Next: Settings' }).click();
  await page
    .getByRole('link', { name: /Review/ })
    .last()
    .click();
  const missing = page
    .getByTestId('readiness')
    .getByRole('listitem')
    .filter({ hasText: 'picture' });
  await expect(missing).toContainText(
    'Choose the picture for a Preparer image field. (Firm seal, page 1)',
  );
  await missing.getByRole('link', { name: 'Fix it' }).click();

  const box = page.getByTestId('field-box').nth(1);
  await box.click();
  const file = page.getByTestId('preparer-image').locator('input[type=file]');
  await file.setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Fake'),
  });
  await expect(page.getByTestId('preparer-image').getByRole('alert')).toHaveText(
    'Choose a PNG or JPG image.',
  );
  await file.setInputFiles({
    name: 'fake-seal.png',
    mimeType: 'image/png',
    buffer: Buffer.from(PNG, 'base64'),
  });
  await expect(page.getByTestId('preparer-image').getByRole('img')).toBeVisible();
  await expect(box.locator('img')).toHaveAttribute('src', /^data:image\/png/);
  await shoot(page, 'fs-preparer-image');
  await page.getByRole('button', { name: 'Save fields' }).click();
  await page.getByRole('link', { name: 'Next: Settings' }).click();
  await page
    .getByRole('link', { name: /Review/ })
    .last()
    .click();
  await expect(page.getByRole('heading', { name: 'Review and send' })).toBeVisible();
  await expect(page.getByText('Choose the picture')).toHaveCount(0);
});
