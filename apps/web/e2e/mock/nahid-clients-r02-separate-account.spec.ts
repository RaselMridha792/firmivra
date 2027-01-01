import { expect, type Page, test } from '@playwright/test';

// Clients Review 3 R02 (Sign-ups, Possible Match): Approve as Separate Account. The Owner sees the
// matched record and what it shares, says why it is a different person, and in one step the record
// is marked not this person and the request is approved as a new client; nothing is merged. An
// email match never offers it. In mock mode (playwright.mock.config.ts) as the Owner: Lee Roe
// matches CL-10005 by phone, Sam Poe matches CL-10003 by email. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const panel = (page: Page) => page.getByTestId('sign-up-panel');
const shots = 'e2e/screenshots/nahid-clients-r02';

async function review(page: Page, name: string) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/sign-ups'));
  await page.getByRole('button', { name: `Review ${name}'s request` }).click();
  await expect(panel(page).getByTestId('match-alert')).toBeVisible({ timeout: 60_000 });
}

test('R02: Approve as Separate Account names the match, needs a reason, and approves a new client', async ({
  page,
}) => {
  await review(page, 'Lee Roe');
  await panel(page).getByRole('button', { name: 'Approve as Separate Account' }).click();
  const dialog = page.getByRole('dialog', { name: 'Approve as Separate Account' });
  await expect(dialog.getByTestId('separate-candidates')).toContainText(
    'CL-10005 · Lee Roe matched on phone number',
  );
  await expect(dialog).toContainText('These records stay as they are');
  const submit = dialog.getByRole('button', { name: 'Approve as Separate Account' });
  await expect(submit).toBeDisabled();
  await dialog.getByLabel('Why this is a different person').fill('Different date of birth (fake)');
  // Lee wasn't sure of the account type (R04), so it is confirmed here too, as on Approve.
  await expect(submit).toBeDisabled();
  await dialog.getByLabel('Account type for the client record').selectOption('INDIVIDUAL');
  await expect(submit).toBeEnabled();
  await page.screenshot({ path: `${shots}/separate-dialog.png` });
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText('Lee Roe is approved as a new client. Nothing was merged.'),
  ).toBeVisible();

  // The request is decided, and its history keeps the reason with the Not a Match step.
  await page.getByRole('tab', { name: /Approved/ }).click();
  await page.getByRole('button', { name: "Review Lee Roe's request" }).click();
  const activity = page.getByTestId('sign-up-activity');
  await expect(activity).toContainText('Different date of birth (fake)');
  await expect(activity).toContainText('Fake Owner');
  await page.screenshot({ path: `${shots}/approved-history.png` });
});

test('R02: an email match never offers Approve as Separate Account', async ({ page }) => {
  await review(page, 'Sam Poe');
  await expect(
    panel(page).getByRole('button', { name: 'Approve as Separate Account' }),
  ).toHaveCount(0);
});
