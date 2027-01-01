import { expect, type Page, test } from '@playwright/test';

// Client Portal Review 3, R06: files dropped on the Documents page's Quick Upload card open Upload
// Document with them queued; files it can't take are named. Mock mode, synthetic files only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

async function dropOnQuickUpload(
  page: Page,
  files: { name: string; type: string; size: number }[],
) {
  const transfer = await page.evaluateHandle((list) => {
    const dt = new DataTransfer();
    for (const f of list)
      dt.items.add(new File([new Uint8Array(f.size)], f.name, { type: f.type }));
    return dt;
  }, files);
  const zone = page.getByTestId('quick-upload-dropzone');
  await zone.dispatchEvent('dragover', { dataTransfer: transfer });
  await zone.dispatchEvent('drop', { dataTransfer: transfer });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(app('/documents'));
  await expect(page.getByTestId('quick-upload-dropzone')).toBeVisible({ timeout: 60_000 });
});

test('R06: files dropped on Quick Upload open Upload Document with them queued', async ({
  page,
}) => {
  await dropOnQuickUpload(page, [
    { name: 'Sample_Receipt.pdf', type: 'application/pdf', size: 2048 },
    { name: 'Sample_Tool.exe', type: 'application/x-msdownload', size: 2048 },
  ]);
  await expect(page).toHaveURL(app('/documents/upload'), { timeout: 60_000 });
  await expect(page.getByText('Sample_Receipt.pdf').first()).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'Sample_Tool.exe' })).toBeVisible();
  // Taken once: opening Upload Document again starts empty.
  await page.goto(app('/documents'));
  await page.getByTestId('quick-upload-dropzone').click();
  await expect(page).toHaveURL(app('/documents/upload'));
  await expect(page.getByText('Sample_Receipt.pdf')).toHaveCount(0);
});

test('R06: a drop with no file it can take stays on Documents and says why', async ({ page }) => {
  await dropOnQuickUpload(page, [
    { name: 'Sample_Tool.exe', type: 'application/x-msdownload', size: 2048 },
  ]);
  await expect(
    page.getByTestId('quick-upload-card').getByRole('alert').filter({ hasText: 'Sample_Tool.exe' }),
  ).toBeVisible();
  await expect(page).toHaveURL(app('/documents'));
});

test('R06: with a client chosen, a click or a drop opens Upload Document for that client', async ({
  page,
}) => {
  const client = page.getByLabel('Client', { exact: true });
  const options = client.locator('option');
  await expect(options.nth(1)).toBeAttached({ timeout: 60_000 });
  const id = (await options.nth(1).getAttribute('value')) ?? '';
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  await client.selectOption(id);
  const zone = page.getByTestId('quick-upload-dropzone');
  await expect(zone).toHaveAttribute('href', `/documents/upload?clientId=${id}`);

  await dropOnQuickUpload(page, [
    { name: 'Sample_Receipt.pdf', type: 'application/pdf', size: 2048 },
  ]);
  await expect(page).toHaveURL(app(`/documents/upload?clientId=${id}`), { timeout: 60_000 });
  await expect(page.getByText('Sample_Receipt.pdf').first()).toBeVisible();

  // Opened from the client's address too (`?clientId=`), the click keeps the client.
  await page.goto(app(`/documents?clientId=${id}`));
  await expect(zone).toHaveAttribute('href', `/documents/upload?clientId=${id}`, {
    timeout: 60_000,
  });
  await zone.click();
  await expect(page).toHaveURL(app(`/documents/upload?clientId=${id}`), { timeout: 60_000 });
});
