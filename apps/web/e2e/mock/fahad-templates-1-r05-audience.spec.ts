import { expect, test } from '@playwright/test';

// Templates Review 3 R3-R05 (mock mode, as an Owner): an announcement reaches clients with a portal
// login in the portal and the others by email. Review & Send counts each, says who is left out,
// and previews the portal and the email (with its unsubscribe footer) separately.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/communications`;
const FOOTER = 'Unsubscribe from announcement emails';

test('Review & Send splits an announcement between the portal and email, with both previews', async ({
  page,
}) => {
  await page.goto(`${base}/new?channel=ANNOUNCEMENT`);
  await expect(page.getByTestId('composer-form')).toBeVisible();
  await page.getByLabel('Announcement Name').fill('Office Move (fake)');
  await page.getByLabel('Title').fill('We are moving');
  await page
    .getByTestId('composer-form')
    .getByRole('textbox', { name: /Message/ })
    .fill('Our office moves next month.');
  await page.getByRole('button', { name: 'Choose Recipients' }).click();
  await page.waitForURL(/\/edit$/);
  const modal = page.getByRole('dialog');
  await modal.getByLabel(/All Clients/).check();
  await modal.getByRole('button', { name: /^Apply/ }).click();

  // The composer's preview switches between the portal and the email.
  const preview = page.getByTestId('message-preview');
  const views = preview.getByTestId('announcement-view');
  const frame = preview.frameLocator('[data-testid="composer-preview"]');
  await expect(views.getByRole('button', { name: 'Portal' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(frame.getByText('Our office moves next month.')).toBeVisible();
  await expect(frame.getByText(FOOTER)).toHaveCount(0);
  await views.getByRole('button', { name: 'Email' }).click();
  await expect(frame.getByText(FOOTER)).toBeVisible();

  await page
    .getByRole('button', { name: /^Review/ })
    .first()
    .click();
  const review = page.getByTestId('review-dialog');
  const reach = review.getByTestId('review-reach');
  await expect(reach).toHaveText(/^In the portal: \d+ · By email: \d+$/);
  // Both routes are used, and together they are everyone included.
  const [portal, email] = ((await reach.textContent()) ?? '').match(/\d+/g)!.map(Number);
  expect(portal).toBeGreaterThan(0);
  expect(email).toBeGreaterThan(0);
  const included = Number(
    ((await review.getByTestId('review-included').textContent()) ?? '').match(/\d+/)![0],
  );
  expect(portal! + email!).toBe(included);

  const previews = review.getByTestId('announcement-previews');
  await expect(previews).toContainText('As clients with a portal login see it.');
  await previews.getByRole('button', { name: 'Email' }).click();
  await expect(previews).toContainText('As clients without a portal login get it by email.');
  await expect(
    previews
      .frameLocator('[data-testid="review-preview-email"]')
      .getByText('Important notices about your account will still reach you.'),
  ).toBeVisible();
});
