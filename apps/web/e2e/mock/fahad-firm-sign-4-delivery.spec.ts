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

test('FS-014: email opens follow the Messages Read receipts setting', async ({ page }) => {
  // On (the setting's default): an open shows apart from a view, which is never counted as one.
  let card = await delivery(page, REQUESTS.bookkeeping);
  const dana = card.getByTestId('delivery-recipient').filter({ hasText: 'Dana Greenfield' });
  await expect(dana.getByText('Email opened')).toBeVisible();
  await expect(dana.getByText('Not seen')).toBeVisible();
  await expect(page.getByTestId('delivery-opens-note')).toHaveText(
    'Some email apps block open tracking, so “Not seen” doesn’t mean the email wasn’t read.',
  );

  // Off in Messages settings, then back to the request in the same session (no reload).
  await page.goto(app('/messages/settings'));
  const toggle = page.getByRole('switch', { name: 'Read receipts' });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  // Saved: nothing left to save.
  await expect(page.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
  await page.getByRole('link', { name: 'Firm Sign', exact: true }).first().click();
  await page.getByRole('link', { name: 'View All' }).click();
  await expect(page).toHaveURL(/\/firm-sign\/requests/);
  // The sample requests are from October: past the list's default 30 days.
  await page.getByRole('combobox', { name: 'Last activity' }).selectOption('All Time');
  await page.getByRole('link', { name: 'Bookkeeping Services Agreement' }).first().click();
  card = page.getByTestId('delivery');
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card.getByText('Email opened')).toHaveCount(0);
  await expect(page.getByTestId('delivery-opens-note')).toHaveText(
    'Email opens aren’t tracked: Read receipts is Off in Messages settings.',
  );
});
