import { expect, test } from '@playwright/test';

// Business Advisory Review 3 BA-04 (Documents), in mock mode (mocks/documents.ts): a client with an
// open Business Development (advisory) service gets it as its own upload reason in the portal's
// Upload Documents pop-up, and the file goes to that service. The business reason no longer lists it.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const pdf = {
  name: 'Synthetic_Business_Plan.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4 synthetic'),
};

test('BA-04: the portal offers Business Development uploads, and a file goes to that service', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(portal('/lvp/documents'));
  await page.getByRole('button', { name: 'Upload Documents' }).click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog', { name: 'Upload Documents' });
  const advisory = dialog.getByRole('button', {
    name: /Upload documents for my Business Development services/,
  });
  await expect(advisory).toBeEnabled({ timeout: 60_000 });

  // The business reason lists the other business services only.
  await dialog
    .getByRole('button', { name: /Upload more documents for my business services/ })
    .click();
  const service = dialog.getByLabel('Service');
  await expect(service.locator('option', { hasText: 'Business Advisory' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Back' }).click();

  // The Business Development reason lists the advisory service, and the file goes to it.
  await advisory.click();
  await expect(service.locator('option:checked')).toHaveText('Business Advisory');
  await dialog.getByLabel('File').setInputFiles(pdf);
  await dialog.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: 'Synthetic_Business_Plan.pdf was uploaded' }),
  ).toBeVisible();
  await expect(
    page.getByRole('row').filter({ hasText: 'Synthetic_Business_Plan.pdf' }),
  ).toContainText('Business Advisory');
});
