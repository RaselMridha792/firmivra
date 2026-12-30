import { expect, test, type Page } from '@playwright/test';

// Templates M06, in mock mode: the client's Documents tab keeps request checklists (which
// documents to ask for) apart from document messages (words only). A checklist starts Create
// Document Request with its documents; the request's message comes from a Document Request
// template and leaves the documents as chosen. Message About Documents sends words from an Email
// template, the ones about documents suggested first.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const client = '0199b6a1-0000-7000-8000-000000000001';
const app = (path: string) => `http://app.localhost:${port}${path}`;
test.use({ viewport: { width: 1440, height: 1000 } });

async function useTemplate(page: Page, target: string, name: string) {
  await page.locator(`[data-testid="use-template"][data-target="${target}"]`).click();
  const picker = page.getByTestId('template-picker');
  await expect(picker.getByTestId('template-list')).toBeVisible();
  await picker.getByRole('button', { name: `Use ${name}` }).click();
  await page.getByRole('button', { name: 'Use these words' }).click();
  await expect(page.getByTestId('template-review')).toBeHidden();
}

test('M06: a request checklist starts the request; its message comes from a template', async ({
  page,
}) => {
  await page.goto(app(`/clients/${client}/documents`));
  const checklists = page.getByTestId('request-checklists');
  await expect(checklists).toContainText('Personal Tax Documents', { timeout: 60_000 });
  await expect(checklists).toContainText('5 documents');
  await checklists.getByRole('link', { name: 'Request with Personal Tax Documents' }).click();
  await expect(page).toHaveURL(/\/documents\/requests\/new\?clientId=.+&template=.+/);
  await expect(page.getByText('W-2 Forms (All Employers)').first()).toBeVisible({
    timeout: 60_000,
  });

  const note = page.getByTestId('request-message-template');
  await expect(note).toHaveText(
    'A template fills the message only; the documents asked for come from a checklist.',
  );
  await useTemplate(page, 'request-message', 'Secure Document Upload Request');
  await expect(note).toHaveText(
    'Message from “Secure Document Upload Request”. The documents asked for are unchanged.',
  );
  await expect(page.locator('#request-message')).toHaveValue(/upload the requested documents/);
  await expect(page.getByText('W-2 Forms (All Employers)').first()).toBeVisible();
});

test('M06: Message About Documents sends words from a suggested Email template', async ({
  page,
}) => {
  await page.goto(app(`/clients/${client}/documents`));
  await page.getByTestId('document-message-open').click({ timeout: 60_000 });
  await page.locator('[data-testid="use-template"][data-target="document-message"]').click();
  const rows = page.getByTestId('template-picker').getByTestId('template-list').locator('li');
  await expect(rows.first()).toContainText('Suggested');
  await expect(rows.first()).toContainText('Document');
  await page.getByRole('button', { name: 'Use Missing Documents Follow-Up' }).click();
  await page.getByRole('button', { name: 'Use these words' }).click();
  await expect(page.getByTestId('template-review')).toBeHidden();

  const form = page.getByTestId('document-message');
  await expect(form.getByTestId('document-message-template')).toContainText(
    'Missing Documents Follow-Up',
  );
  await expect(form.getByLabel('Subject')).toHaveValue('A few documents are still needed');
  await expect(form.getByLabel('Message')).not.toHaveValue('');
  await page.getByRole('dialog').getByRole('button', { name: 'Send Message' }).click();
  await expect(page.getByTestId('client-documents-notice')).toHaveText('Message sent.');
});
