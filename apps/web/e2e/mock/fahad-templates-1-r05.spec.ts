import { expect, test } from '@playwright/test';

// Templates R3-R05: the no-login unsubscribe page behind an announcement email's link, in mock
// mode (mocks/announcement-unsubscribe.ts). Opening it changes nothing; Unsubscribe is the one
// action. The page never names the client and keeps essential account emails.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const TOKEN =
  '0199c0f0-0000-7000-8000-000000000001.1b4e28ba-2fa1-41d2-883f-0016d3cca4271b4e28ba-2fa1-41d2-883f-0016d3cca427';
const page$ = (slug: string, hash: string) =>
  `http://portal.localhost:${port}/${slug}/unsubscribe${hash}`;

test('opening changes nothing; Unsubscribe confirms and keeps essential emails', async ({
  page,
}) => {
  await page.goto(page$('lvp', `#token=${TOKEN}`));
  const card = page.getByTestId('announcement-unsubscribe');
  await expect(card.getByRole('heading', { name: 'Stop Announcement Emails?' })).toBeVisible();
  await expect(card.getByTestId('essential-notices')).toContainText(
    'You will still get emails about your own account',
  );
  // No client name or email anywhere on the page.
  await expect(card).not.toContainText('@');

  await card.getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(card.getByRole('heading', { name: 'You Are Unsubscribed' })).toBeVisible();
  await expect(card.getByRole('status')).toContainText('no longer send you announcement emails');
});

test('a campaign email’s link opens the same page, with its own words', async ({ page }) => {
  const token = `0199c0f0-0000-7000-8000-000000000001.0199c0f0-0000-7000-8000-00000000c600${'ab'.repeat(32)}`;
  await page.goto(page$('lvp', `#token=${token}`));
  const card = page.getByTestId('announcement-unsubscribe');
  await expect(card.getByRole('heading', { name: 'Stop These Emails?' })).toBeVisible();
  await expect(card.getByTestId('essential-notices')).toBeVisible();
  await card.getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(card.getByRole('heading', { name: 'You Are Unsubscribed' })).toBeVisible();
  await expect(card.getByRole('status')).toContainText('no longer send you these emails');
});

test('a missing or wrong link opens nothing', async ({ page }) => {
  for (const url of [
    page$('lvp', ''),
    page$('lvp', '#token=not-a-token'),
    page$('lvp', `#token=${TOKEN.replace(/7$/, '8')}`),
  ]) {
    await page.goto(url);
    const card = page.getByTestId('announcement-unsubscribe');
    await expect(card.getByRole('heading', { name: 'This Link Has Ended' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Unsubscribe' })).toHaveCount(0);
  }
});
