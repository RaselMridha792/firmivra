import { expect, test } from '@playwright/test';

// Clients Review 3 R13: Resend Email for an existing client share. It says where the email goes
// before sending, sends it without changing the grant, shows what became of it on the grant and
// keeps a record in the access history; a team member's grant has no share email. Mock mode as the
// Owner: document 6 (Tax_Return_2024.pdf) is Jamie Sample's file; synthetic data only.
const port = Number(process.env['WEB_PORT'] ?? '3000') + 1;
const share = (n: number) =>
  `http://app.localhost:${port}/documents/0199b6a5-0000-7000-8000-${String(n).padStart(12, '0')}/share`;
const shots = 'e2e/screenshots/nahid-clients-r13';

test.describe.configure({ timeout: 180_000 });

test('R13: Resend Email names where it goes, sends again, and leaves the grant as it was', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(share(6));
  const current = page.getByTestId('current-access');
  await expect(current.getByTestId('share-row')).toHaveCount(1, { timeout: 60_000 });

  // Share with the client's login first (with sign).
  await page
    .getByLabel('Recipient', { exact: true })
    .selectOption({ label: 'Jamie Sample (jamie.sample@example.test)' });
  await page.getByRole('checkbox', { name: /Allow e-signature/ }).check();
  await page.getByRole('button', { name: 'Share Document' }).click();
  await expect(page.getByText('The document was shared.')).toBeVisible();
  const jamie = current.getByTestId('share-row').filter({ hasText: 'Jamie Sample' });
  await expect(jamie).toContainText('View · Download · Sign');

  // A team member's grant has no share email.
  await current.getByRole('button', { name: 'Access of Sam Carter' }).click();
  await expect(page.getByRole('menuitem', { name: 'Change Access' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Resend Email' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // The client's grant: it asks first, naming the address.
  await current.getByRole('button', { name: 'Access of Jamie Sample' }).click();
  await page.getByRole('menuitem', { name: 'Resend Email' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send the share email again?' });
  await expect(dialog.getByTestId('resend-email')).toContainText(
    "It goes to jamie.sample@example.test, the client's main portal login, with a portal notice.",
  );
  await expect(dialog).toContainText('access stays as it is');
  await page.screenshot({ path: `${shots}/resend-asks.png` });
  await dialog.getByRole('button', { name: 'Send Email' }).click();
  await expect(dialog).toBeHidden();

  // What became of it, on the grant; the grant itself unchanged.
  await expect(jamie.getByTestId('share-email-result')).toHaveText(
    'The share email was sent again to jamie.sample@example.test.',
  );
  await expect(jamie).toContainText('View · Download · Sign');
  await current.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/resend-sent.png` });

  // Logged in the access history.
  await page.getByRole('tab', { name: 'Access History' }).click();
  await expect(page.getByTestId('access-history')).toContainText('Share email sent again');
  await page.screenshot({ path: `${shots}/resend-history.png` });
});
