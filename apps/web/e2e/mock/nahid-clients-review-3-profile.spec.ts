import { expect, test } from '@playwright/test';

// Clients Review 3 (#84), PR 3: the client profile. R17: the header shows the client's status, and
// Set status / Mark Inactive / Reactivate change this one client (Archive stays separate). R21: the
// identity stays pinned as the page scrolls, one Back pattern (the breadcrumb hides when Back to …
// shows), and a short Needs attention list from the summary. In mock mode
// (playwright.mock.config.ts) as the Owner; mock client 1 is Active, with two missing documents,
// two unread messages, one open intake form and no balance. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const clientId = '0199b6a1-0000-7000-8000-000000000001';
const profile = `http://app.localhost:${port}/clients/${clientId}`;
const shots = 'e2e/screenshots/nahid-clients-review-3-profile';

test('R17: the header shows the status; Mark Inactive and Reactivate change only this client', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(profile);
  const status = page.getByTestId('client-status');
  await expect(status).toHaveText('Active', { timeout: 60_000 });

  const menu = page.getByRole('button', { name: /Set status for/ });
  await menu.click();
  await page.getByRole('menuitem', { name: 'Mark Inactive' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(/Mark .+ inactive\?/);
  await expect(dialog.getByTestId('status-change')).toHaveText('Active → Inactive');
  await expect(dialog).toContainText('Archive is a separate action');
  await page.screenshot({ path: `${shots}/r17-mark-inactive.png` });
  await dialog.getByRole('button', { name: 'Mark Inactive' }).click();
  await expect(dialog).toBeHidden();
  await expect(status).toHaveText('Inactive');
  // Inactive is not archived: the record can still be changed and archived on its own.
  await expect(page.getByText('Archived', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Archive client' })).toBeVisible();

  await menu.click();
  await expect(page.getByRole('menuitem', { name: 'Mark Inactive' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Reactivate' }).click();
  await expect(dialog.getByTestId('status-change')).toHaveText('Inactive → Active');
  await dialog.getByRole('button', { name: 'Reactivate' }).click();
  await expect(status).toHaveText('Active');

  // Set status moves to any other stage.
  await menu.click();
  await page.getByRole('menuitem', { name: 'On Hold' }).click();
  await dialog.getByRole('button', { name: 'Change Status' }).click();
  await expect(status).toHaveText('On Hold');
  await page.screenshot({ path: `${shots}/r17-header-status.png` });
});

test('R21: the identity stays pinned, one Back pattern, and Needs attention from the summary', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(profile);
  await expect(page.getByTestId('client-status')).toHaveText('Active', { timeout: 60_000 });

  // Needs attention: only what needs doing, each opening its place.
  const attention = page.getByTestId('needs-attention');
  await expect(attention).toContainText('2 missing documents', { timeout: 60_000 });
  await expect(attention).toContainText('2 unread messages');
  await expect(attention).toContainText('1 open intake form');
  await expect(attention).not.toContainText('due');

  // The pinned identity shows only once the header has scrolled away.
  const pinned = page.getByTestId('client-identity');
  await expect(pinned).toBeHidden();
  await page.mouse.wheel(0, 900);
  await expect(pinned).toBeVisible();
  await expect(pinned).toContainText(/Client ID CL-\d+/);
  await expect(pinned).toContainText('Active');
  const box = await pinned.boundingBox();
  expect(box?.y ?? -1).toBeLessThanOrEqual(1);
  await page.screenshot({ path: `${shots}/r21-pinned-identity.png` });
  await page.mouse.wheel(0, -2000);
  await expect(pinned).toBeHidden();

  // Opened plainly: the breadcrumb. Opened from elsewhere: Back to there, and no breadcrumb.
  await expect(page.getByTestId('client-breadcrumb')).toBeVisible();
  await expect(page.getByTestId('back-to-origin')).toHaveCount(0);
  await page.goto(`${profile}?from=${encodeURIComponent('/dashboard')}`);
  await expect(page.getByTestId('back-to-origin')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('client-breadcrumb')).toBeHidden();
  await page.screenshot({ path: `${shots}/r21-one-back.png` });

  // A Needs attention link opens its place with Back to the client.
  await page.goto(profile);
  await attention.getByRole('link', { name: '2 unread messages' }).click();
  await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/messages\\?unread=1&from=`), {
    timeout: 60_000,
  });
  await expect(page.getByTestId('back-to-origin')).toHaveText(/Back to Client/);
  await expect(page.getByTestId('client-breadcrumb')).toBeHidden();
});
