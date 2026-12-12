import { expect, type Page, test } from '@playwright/test';

// Tax Returns Review 3, F05 (Dec 13): the new-message email may carry the message's PDFs as
// attachments, each locked with a password typed at the send (never stored). The portal stays the
// default; the choice comes with the document links only. A file that can't go locked (not a PDF,
// not scanned clean yet, over the limit) stays a portal link and the composer says why. Mock mode
// as the Owner on Jamie Sample's conversation; the mock resolves the choices as the API does.
// Nothing is sent. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 180_000 });

const openJamie = async (page: Page) => {
  await page.goto(app('/messages'));
  await page.getByLabel('Search messages').fill('jamie');
  await expect(page.getByTestId('thread-row').first()).toContainText('Jamie Sample');
  await page.getByTestId('thread-row').first().click();
  await expect(page.getByTestId('conversation')).toContainText('Jamie Sample');
};

test('Messages Settings: protected PDFs are offered with the links only, off by default', async ({
  page,
}) => {
  await page.goto(app('/messages/settings'));
  const card = page.getByRole('region', { name: 'Client Email for New Messages' });
  const links = card.getByRole('switch', { name: "Link the message's documents" });
  const attach = card.getByRole('switch', { name: 'Also attach PDFs, password protected' });
  await expect(links).not.toBeChecked();
  await expect(attach).toHaveCount(0);
  await links.click();
  await expect(attach).not.toBeChecked();
  await attach.click();
  const note = card.getByTestId('protected-pdf-note');
  await expect(note).toContainText('PDFs up to 10 MB in total');
  await expect(note).toContainText('Firmivra never stores it');
  await expect(note).toContainText('stay sign-in links to the portal');
  // Links off: the attachments go too.
  await links.click();
  await expect(attach).toHaveCount(0);
  await expect(note).toHaveCount(0);
});

test('a reply locks its clean PDFs with a password; other files stay portal links', async ({
  page,
}) => {
  await openJamie(page);
  await page.getByRole('button', { name: 'Attach files' }).click();
  const docs = page.getByTestId('attach-dialog').getByRole('region', { name: 'Client documents' });
  for (const name of [/Engagement_Letter_2025\.pdf/, /Driver_License\.jpg/, /1099-NEC_2025\.pdf/]) {
    await docs.getByRole('checkbox', { name }).check();
  }
  await page.getByRole('button', { name: 'Attach (3)' }).click();
  await page.getByLabel('Type a message').fill('Your letter and the files you asked for (fake).');

  const choices = page.getByTestId('conversation').getByTestId('email-choices');
  await choices.locator('summary').click();
  await expect(choices.getByLabel('Attach PDFs, password protected')).toHaveCount(0);
  await choices.getByLabel('Link its documents in the email').check();
  await choices.getByLabel('Attach PDFs, password protected').check();
  const files = choices.getByTestId('protected-pdf-files');
  await expect(files).toContainText('Engagement_Letter_2025.pdf: attached, locked');
  await expect(files).toContainText('Driver_License.jpg: a portal link (only PDFs can be locked)');
  await expect(files).toContainText(
    '1099-NEC_2025.pdf: a portal link (the security scan has not passed yet)',
  );
  await expect(choices.getByTestId('protected-pdfs')).toContainText('Firmivra never stores it');

  // No password, or one too short: nothing goes.
  const send = page.getByRole('button', { name: 'Send message' });
  await expect(page.getByTestId('protected-pdf-problem')).toHaveText(
    'Enter the password that will lock the PDFs',
  );
  await expect(send).toBeDisabled();
  const password = choices.getByLabel('Password for the PDFs *');
  await expect(password).toHaveAttribute('type', 'password');
  await expect(password).toHaveAttribute('autocomplete', 'new-password');
  await password.fill('short');
  await expect(page.getByTestId('protected-pdf-problem')).toHaveText('Use at least 8 characters');
  await expect(send).toBeDisabled();
  await password.fill('Fake-Pass-2026');
  await expect(page.getByTestId('protected-pdf-problem')).toHaveCount(0);

  // Saved for Jamie: the choice is kept, never the password.
  await choices.getByLabel("Save as Jamie Sample's preference").check();
  await expect(choices).toContainText('The password is not saved');
  await expect(send).toBeEnabled();
  await send.click();
  const sent = page.getByTestId('conversation').getByRole('listitem').filter({
    hasText: 'Your letter and the files you asked for (fake).',
  });
  await expect(sent.getByTestId('message-files')).toContainText('Engagement_Letter_2025.pdf');
  await expect(page.getByTestId('chosen-files')).toHaveCount(0);
  await expect(choices.locator('summary')).toContainText('protected PDFs');
  // The next message starts with an empty password (the choices stay unfolded or are opened).
  await choices.evaluate((el) => {
    (el as HTMLDetailsElement).open = true;
  });
  await expect(choices.getByTestId('protected-pdfs')).toContainText(
    'Attach PDFs to this message to send them locked.',
  );
  await expect(choices.getByLabel('Password for the PDFs *')).toHaveCount(0);
});
