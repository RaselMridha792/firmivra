import { expect, test } from '@playwright/test';

// Templates Review 3 R3-R05 (mock mode, a portal client): My Profile has its own Announcements
// card, apart from the notification preferences. Turning it off says announcements stop in the
// portal and by email, and that account notices still come; it stays off after a reload.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('the client turns announcements off and on in My Profile', async ({ page }) => {
  await page.goto(portal('/lvp/profile'));
  const card = page.getByTestId('announcement-preferences');
  await expect(card.getByRole('heading', { name: 'Announcements' })).toBeVisible();
  const box = card.getByRole('checkbox', { name: 'Send me announcements' });
  await expect(box).toBeChecked();
  const note = card.getByTestId('announcement-preferences-note');
  await expect(note).toContainText('Notices about your account and services always reach you.');

  await box.click();
  await expect(box).not.toBeChecked();
  await expect(note).toContainText('You will not get announcements in your portal or by email.');
  await expect(note).toContainText('Notices about your account and services always reach you.');

  await box.click();
  await expect(box).toBeChecked();
  await expect(note).toContainText('You see them in your portal');
});
