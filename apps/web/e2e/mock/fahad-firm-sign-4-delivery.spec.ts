import { expect, type Page, test } from '@playwright/test';

// FS-014: the request page's Delivery card shows how each recipient's emails went, when they
// opened their link and viewed the document, and sends a failed invitation again. Mock data only
// (the mock's bounced mailbox is Maria Lopez's).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const REQUESTS = {
  bookkeeping: '0199b6e0-0000-7000-8000-000000000002',
  intake: '0199b6e0-0000-7000-8000-000000000003',
};

const delivery = async (page: Page, id: string) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(app(`/firm-sign/requests/${id}`));
  const card = page.getByTestId('delivery');
  await expect(card).toBeVisible({ timeout: 15_000 });
  return card;
};

test('FS-014: a failed invitation shows as failed and can be sent again', async ({ page }) => {
  const card = await delivery(page, REQUESTS.intake);
  const maria = card.getByTestId('delivery-recipient').filter({ hasText: 'Maria Lopez' });
  await expect(maria.getByText('By email')).toBeVisible();
  await expect(maria.getByText('Signing invitation')).toBeVisible();
  await expect(maria.getByText('Couldn’t be delivered after 5 tries')).toBeVisible();
  await expect(maria.getByText('Not yet')).toHaveCount(2);
  // Never an address or a link on the card.
  await expect(maria).not.toContainText('@');

  await maria.getByRole('button', { name: 'Send again to Maria Lopez' }).click();
  await expect(maria.getByRole('status')).toHaveText('Sent again to Maria Lopez.');
  // The reminder went out and is now the newest email, so there is nothing to retry.
  await expect(maria.getByText('Reminder')).toBeVisible();
  await expect(maria.getByRole('button', { name: 'Send again to Maria Lopez' })).toHaveCount(0);
});

test('FS-014: a delivered invitation shows when the link was opened and viewed', async ({
  page,
}) => {
  const card = await delivery(page, REQUESTS.bookkeeping);
  const dana = card.getByTestId('delivery-recipient').filter({ hasText: 'Dana Greenfield' });
  await expect(dana.getByText('Signing invitation')).toBeVisible();
  await expect(dana.getByText('Sent', { exact: true })).toBeVisible();
  await expect(dana.getByText('Not yet')).toHaveCount(0);
  await expect(dana.getByRole('button', { name: /Send again/ })).toHaveCount(0);
});
