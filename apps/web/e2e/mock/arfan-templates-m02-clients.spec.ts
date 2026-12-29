import { expect, type Page, test } from '@playwright/test';

// Templates Review 3 M02: the emails an action sends (invite, approve, decline) and the
// document-ready message take the firm's own template words where the action is confirmed. A new
// sign-up and an existing client are named apart. Mock mode as the Owner. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/screenshots/arfan-templates-m02';

test.describe.configure({ timeout: 180_000 });
test.use({ viewport: { width: 1440, height: 1000 } });

/** John Doe waits with no match, so the request can be approved. */
async function openJohn(page: Page) {
  await page.goto(app('/sign-ups'));
  await page.getByRole('button', { name: "Review John Doe's request" }).click({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Approve', exact: true }).first()).toBeEnabled();
}

/** Chooses a template in the action's dialog, after checking who the picker says it is for. */
async function pick(page: Page, target: string, name: string, audience: RegExp) {
  await page.locator(`[data-testid="use-template"][data-target="${target}"]`).click();
  const picker = page.getByRole('dialog').filter({ has: page.getByTestId('template-picker') });
  await expect(picker.last()).toContainText(audience);
  await page
    .getByTestId('template-picker')
    .getByRole('button', { name: `Use ${name}` })
    .click();
  await page.getByRole('button', { name: 'Use these words' }).click();
}

test('approve: a new sign-up gets the firm’s welcome words', async ({ page }) => {
  await openJohn(page);
  await page
    .getByRole('button', { name: 'Approve', exact: true })
    .first()
    .click({ timeout: 60_000 });
  const ask = page.getByRole('dialog', { name: /^Approve / });
  await expect(ask.getByTestId('action-email')).toContainText('The standard email is sent.');
  await pick(page, 'Approve', 'New Client Welcome Email', /new sign-up, not an existing client/);
  await expect(ask.getByLabel('Email subject')).toHaveValue(/^Welcome to /);
  await ask.getByLabel('Email subject').fill('');
  await expect(ask.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
  await ask.getByLabel('Email subject').fill('Welcome to our firm');
  await page.screenshot({ path: `${shots}/approve.png` });
  await ask.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(ask).toBeHidden();
});

test('decline: the words show only while the email is on', async ({ page }) => {
  await openJohn(page);
  await page
    .getByRole('button', { name: 'Decline', exact: true })
    .first()
    .click({ timeout: 60_000 });
  const ask = page.getByRole('dialog', { name: /^Decline / });
  await expect(ask.getByTestId('action-email')).toContainText('Your reason above is never in it.');
  await ask.getByRole('checkbox').uncheck();
  await expect(ask.getByTestId('action-email')).toHaveCount(0);
  await ask.getByRole('checkbox').check();
  await pick(page, 'Decline', 'General Client Follow-Up', /whose sign-up you decline/);
  await expect(ask.getByLabel('Email message')).toHaveValue(/^Hello John,/);
  await page.screenshot({ path: `${shots}/decline.png` });
  await ask.getByRole('button', { name: 'Use the standard email' }).click();
  await expect(ask.getByLabel('Email message')).toHaveCount(0);
  // The reason is optional: left empty, Decline still goes through.
  await ask.getByRole('button', { name: 'Decline', exact: true }).click();
  await expect(ask).toBeHidden();
});

test('invite: an existing client gets the invitation in the firm’s words', async ({ page }) => {
  await page.goto(app('/sign-ups'));
  await page.getByRole('tab', { name: /^Invitations/ }).click({ timeout: 60_000 });
  await page
    .getByTestId('sign-ups-invitations')
    .getByRole('button', { name: /^Invite / })
    .first()
    .click();
  const ask = page.getByRole('dialog', { name: /^Invite / });
  await pick(page, 'Invitation', 'Client Portal Invitation', /already have, not a new sign-up/);
  await expect(ask.getByLabel('Email subject')).toHaveValue(/secure client portal/);
  await page.screenshot({ path: `${shots}/invite.png` });
  await ask.getByRole('button', { name: 'Send Invitation' }).click();
  await expect(page.getByTestId('invitations-notice')).toContainText('Invitation sent to');
});

test('document ready: after a share, a message to the client from the same page', async ({
  page,
}) => {
  await page.goto(app('/documents/0199b6a5-0000-7000-8000-000000000006/share'));
  await page
    .getByLabel('Recipient', { exact: true })
    .selectOption({ label: 'Jamie Sample (jamie.sample@example.test)' }, { timeout: 60_000 });
  await page.getByRole('button', { name: 'Share Document' }).click();
  await page.getByTestId('tell-client').getByRole('button', { name: 'Write a Message' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Message' });
  await expect(dialog.getByLabel('Subject')).toHaveValue('A document is ready for you');
  await expect(
    dialog.locator('[data-testid="use-template"][data-target="New Message"]'),
  ).toBeVisible();
  await dialog.locator('#new-message').fill('Your document is ready (fake).');
  await page.screenshot({ path: `${shots}/document-ready.png` });
  await dialog.getByRole('button', { name: 'Send Message' }).click();
  await expect(page.getByTestId('tell-client')).toHaveCount(0);
});
