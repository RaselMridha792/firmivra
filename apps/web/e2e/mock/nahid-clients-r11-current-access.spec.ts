import { expect, test, type Page } from '@playwright/test';

// Clients Review 3 R11: Current Access shows who has access and why before the explicit grants. A
// file shown in the client's portal never reads "Only your team". Mock mode as the Owner: document 5
// (Engagement_Letter_2025.pdf) is shown to Jamie Sample with no grant; document 7 is internal.
// Synthetic data only.
const port = Number(process.env['WEB_PORT'] ?? '3000') + 1;
const share = (n: number) =>
  `http://app.localhost:${port}/documents/0199b6a5-0000-7000-8000-${String(n).padStart(12, '0')}/share`;
const shots = 'e2e/screenshots/nahid-clients-r11';

test.describe.configure({ timeout: 180_000 });

async function open(page: Page, n: number) {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(share(n));
  const current = page.getByTestId('current-access');
  await expect(current.getByTestId('access-inherited')).toBeVisible({ timeout: 60_000 });
  return current;
}

test('R11: a file shown to the client names the client login and its basis, not "Only your team"', async ({
  page,
}) => {
  const current = await open(page, 5);
  await expect(current.getByTestId('access-visibility')).toHaveText(
    "Visible to the client: it shows in their portal's Firm Uploaded Documents.",
  );
  const inherited = current.getByTestId('access-inherited');
  await expect(inherited).toContainText('Owners and Admins');
  await expect(inherited).toContainText('Jamie Sample');
  await expect(inherited).toContainText('Household login: sees files shared with the client');
  await expect(current).toContainText('Nobody was given access on its own.');
  await expect(current).not.toContainText('Only your team');
  await current.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/visible-file.png` });
});

test('R11: an internal file says so, and no client login has access', async ({ page }) => {
  const current = await open(page, 7);
  await expect(current.getByTestId('access-visibility')).toHaveText(
    'Internal: the client does not see this file in their portal.',
  );
  const inherited = current.getByTestId('access-inherited');
  await expect(inherited).toContainText('Owners and Admins');
  await expect(inherited).not.toContainText('Household login');
  await page.screenshot({ path: `${shots}/internal-file.png` });
});
