import { expect, test, type Page } from '@playwright/test';

// Clients Review 3 R12: the client's "New document" notice for a shared file opens that exact
// file under Firm Uploaded Documents, from the Notifications page and from the email's link (the
// same page: /lvp/documents?source=firm&doc=<id>); a file this login can't see says so and leaves
// the client on the list. Mock mode, the portal's client; synthetic files only
// (mocks/notifications.ts: the share notice names Engagement_Letter_2025.pdf).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const shots = 'e2e/screenshots/nahid-clients-r12';
const sharedPage = /\/lvp\/documents\?source=firm&doc=[0-9a-f-]{36}$/;

test.describe.configure({ timeout: 180_000 });

async function expectSharedFile(page: Page) {
  await expect(page).toHaveURL(sharedPage, { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Firm Documents' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(
    page.getByRole('heading', { name: 'Firm Uploaded Documents' }).first(),
  ).toBeVisible();
  const details = page.getByRole('dialog', { name: 'Document Details' });
  await expect(details).toContainText('Engagement_Letter_2025.pdf', { timeout: 60_000 });
  await expect(details).not.toContainText('W-2_2025.pdf');
  return details;
}

test('R12: the share notice opens the shared file itself under Firm Uploaded Documents', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/notifications'));
  await page
    .getByRole('button', { name: /Your firm shared a document/ })
    .click({ timeout: 60_000 });
  const details = await expectSharedFile(page);
  await page.screenshot({ path: `${shots}/notice-opens-file.png` });

  // Closing the details stays on Firm Uploaded Documents, with the file in the list.
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await expect(page).toHaveURL(/\/lvp\/documents\?source=firm$/);
  await expect(page.getByRole('main')).toContainText('Engagement_Letter_2025.pdf');
});

test("R12: the email's link opens the same file, and a file this login can't see says so", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  // The email carries the same page as the notice (the API test checks the address it sends).
  await page.goto(portal('/lvp/notifications'));
  const notice = page.getByRole('button', { name: /Your firm shared a document/ });
  await notice.click({ timeout: 60_000 });
  await expect(page).toHaveURL(sharedPage, { timeout: 60_000 });
  const link = new URL(page.url());
  await page.goto(portal('/lvp/dashboard'));
  await page.goto(portal(`${link.pathname}${link.search}`));
  await expectSharedFile(page);

  // A file that was removed, or shared with another login: a plain message, never another file,
  // and the list stays to go on from.
  await page.goto(portal('/lvp/documents?source=firm&doc=00000000-0000-4000-8000-000000000000'));
  await expect(page.getByTestId('shared-file-missing')).toContainText(
    "That file isn't in this list.",
    { timeout: 60_000 },
  );
  await expect(page.getByRole('dialog', { name: 'Document Details' })).toBeHidden();
  await expect(
    page.getByRole('heading', { name: 'Firm Uploaded Documents' }).first(),
  ).toBeVisible();
  await page.getByTestId('shared-file-missing').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/file-unavailable.png` });
});
