import { expect, test } from '@playwright/test';

// Firm Sign FS-R32, the lead's #71 items 1 to 3 (mock mode, as an Owner): the review step names
// the folder the signed copy goes to, a completed request links to its filed signed PDF and
// certificate in the client's Documents, and a filed file links back to its request.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
/** The mock's first client, Jamie Sample. */
const JAMIE = '0199b6a1-0000-7000-8000-000000000001';
/** The mock's first request: completed, with its signed PDF and certificate filed. */
const COMPLETED = '0199b6e0-0000-7000-8000-000000000001';

test('the review step shows the folder the signed copy goes to', async ({ page }) => {
  await page.goto(app(`/firm-sign/new?clientId=${JAMIE}`));
  await page.getByLabel('Document name').fill('Synthetic Filed Folder');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/prepare$/);
  await page
    .getByRole('navigation', { name: 'Steps' })
    .getByRole('link', { name: 'Review and send' })
    .click();
  const folder = page.getByTestId('review-filed-to');
  // No service yet: the folder isn't known.
  await expect(folder).toHaveText('Choose the client and the service above');
  await page.getByLabel('Service').selectOption({ label: '2025 Personal Tax' });
  await expect(folder).toHaveText(/^.+ › Documents › 2025 Personal Tax › Signed Documents$/);
});

test('a completed request links to its filed signed PDF and certificate', async ({ page }) => {
  await page.goto(app(`/firm-sign/requests/${COMPLETED}`));
  const filed = page.getByTestId('request-filed');
  await expect(filed.getByTestId('filed-final')).toHaveText('Signed document');
  await expect(filed.getByTestId('filed-certificate')).toHaveText('Completion certificate');
  await expect(filed.getByTestId('filed-final')).toHaveAttribute(
    'href',
    /^\/documents\/0199b6e6-0000-7000-8000-000000000002/,
  );
  await expect(filed.getByTestId('filed-client-documents')).toHaveAttribute(
    'href',
    /^\/clients\/[0-9a-f-]+\/documents$/,
  );
});

test('a request still being signed has no filed links', async ({ page }) => {
  await page.goto(app('/firm-sign/requests/0199b6e0-0000-7000-8000-000000000002'));
  await expect(page.getByTestId('request-client')).toBeVisible();
  await expect(page.getByTestId('request-filed')).toHaveCount(0);
});

test("a filed file in the client's Documents links back to its request", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(app(`/clients/${JAMIE}/documents`));
  const table = page.getByTestId('client-documents-table');
  const row = table.getByRole('row').filter({ hasText: 'Engagement_Letter_2025.pdf' });
  const back = row.getByTestId('document-esign-request');
  await expect(back).toHaveText('From a signature request');
  // A file the client uploaded has no such link.
  await expect(
    table
      .getByRole('row')
      .filter({ hasText: 'W-2_2025.pdf' })
      .getByTestId('document-esign-request'),
  ).toHaveCount(0);
  await back.click();
  await expect(page).toHaveURL(new RegExp(`/firm-sign/requests/${COMPLETED}`));
  await expect(page.getByTestId('request-filed')).toBeVisible();
});
