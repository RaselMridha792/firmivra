import { expect, type Page, test } from '@playwright/test';

// Business Advisory Review 3 BA-06 (Portal signup), in mock mode as the Owner
// (mocks/client-auth.ts): a sign-up from an invitation names the Client ID it was meant for, and
// nothing is linked or approved by itself. A record matched only by phone is never named invited;
// it waits for a member's checks and resolution. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const panel = (page: Page) => page.getByTestId('sign-up-panel');

test('BA-06: the invited Client ID is named, and the request waits for the firm', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/sign-ups'));
  await page.getByRole('button', { name: "Review Jane Roe's request" }).click({ timeout: 60_000 });
  const p = panel(page);
  await expect(p.getByTestId('invited-CL-10002')).toHaveText(
    'Invited to the portal as Client ID CL-10002',
  );
  // Never merged automatically: Approve stays off, and linking needs the checks first.
  await expect(p.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
  await expect(p.getByRole('button', { name: 'Link Existing Record' })).toBeDisabled();

  // A phone-only match is not the invited record.
  await page.getByRole('button', { name: "Review Lee Roe's request" }).click();
  await expect(p).toContainText('CL-10005 · Lee Roe · same phone number');
  await expect(p.getByTestId('invited-CL-10005')).toHaveCount(0);
  await expect(p.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
});
