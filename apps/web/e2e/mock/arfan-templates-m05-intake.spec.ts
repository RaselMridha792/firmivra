import { expect, type Page, test } from '@playwright/test';
import { takeWords } from './template-words';

// Templates Review 3 M05: a form's invite, resume reminder, missing-information request and
// receipt, each its own message in the firm's template words. Mock mode as the Owner. Synthetic.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const form = (n: number, tab = '') =>
  app(`/intake-forms/0199c0d0-0a00-7000-8000-${String(n).padStart(12, '0')}${tab}`);
const shots = 'e2e/screenshots/arfan-templates-m05';

test.describe.configure({ timeout: 180_000 });
test.use({ viewport: { width: 1440, height: 1000 } });

async function pick(page: Page, target: string, name: string) {
  await page
    .locator(`[data-testid="use-template"][data-target="${target}"]`)
    .click({ timeout: 60_000 });
  await page
    .getByTestId('template-picker')
    .getByRole('button', { name: `Use ${name}`, exact: true })
    .click();
  await expect(page.getByTestId('review-recipient')).toContainText('@example.test');
  await takeWords(page);
}

test('invite: the form’s email is worded from a template, and an open field holds the send', async ({
  page,
}) => {
  await page.goto(app('/intake-forms/send?formId=0199c0d0-0f00-7000-8000-000000000001'));
  const words = page.getByTestId('send-words');
  await expect(words).toContainText('Choose who it goes to first', { timeout: 60_000 });
  await page.getByRole('button', { name: /^Client \*/ }).click();
  await page.getByRole('option', { name: /Jamie Sample/ }).click();
  await page.getByRole('radio', { name: /^Email/ }).check();
  await pick(page, 'Form Invite', 'Tax Organizer Ready');
  // The words had their open fields filled in the review; the subject still holds its own.
  const message = page.getByRole('textbox', { name: /^Message/ });
  await expect(message).toHaveValue(/^Hello Jamie,/);
  await expect(message).toHaveValue(/here: the link below\./);
  // The form's service shows whose questions and rules it has.
  await expect(page.getByTestId('send-form-card')).toContainText('42 questions · ');
  await expect(page.getByTestId('send-words-unfilled')).toContainText('[Tax Year]');
  await expect(page.getByText('Ready to Send')).toHaveCount(0);
  await page.screenshot({ path: `${shots}/invite.png`, fullPage: true });
  await page.getByRole('button', { name: 'Send Form' }).click();
  await expect(page.getByText(/^Replace \[Tax Year\].* first\.$/)).toBeVisible();
  await expect(page.getByTestId('send-result')).toHaveCount(0);

  const subject = page.getByRole('textbox', { name: /^Subject/ });
  await subject.fill((await subject.inputValue()).replaceAll('[Tax Year]', '2026'));
  await expect(page.getByTestId('send-words-unfilled')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send Form' }).click();
  await expect(page.getByTestId('send-result')).toContainText('Form Sent');
});

test('another recipient never keeps the first one’s words', async ({ page }) => {
  await page.goto(app('/intake-forms/send'));
  await page.getByRole('button', { name: /^Client \*/ }).click({ timeout: 60_000 });
  await page.getByRole('option', { name: /Jamie Sample/ }).click();
  await pick(page, 'Form Invite', 'General Client Follow-Up');
  const message = page.getByRole('textbox', { name: /^Message/ });
  await expect(message).toHaveValue(/Jamie/);
  await page.getByRole('button', { name: /^Client \*/ }).click();
  await page.getByRole('option', { name: /Morgan Lee/ }).click();
  await expect(message).not.toHaveValue(/Jamie/);
  await expect(message).toHaveValue(/^Hi Morgan,/);
});

test('resume reminder: Send Follow-Up asks first, with the firm’s words', async ({ page }) => {
  await page.goto(form(4));
  await page.getByRole('button', { name: 'Send Follow-Up' }).click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog', { name: 'Send Follow-Up' });
  await expect(dialog).toContainText('Remind Selma Shields to finish');
  await pick(page, 'Form Reminder', 'General Client Follow-Up');
  await expect(dialog.getByLabel('Email message')).toHaveValue(/^Hello Selma,/);
  await dialog
    .getByLabel('Email message')
    .fill('Hello Selma,\nYour answers are saved. Please finish your form with the link below.');
  await page.screenshot({ path: `${shots}/reminder.png` });
  await dialog.getByRole('button', { name: 'Send Reminder' }).click();
  await expect(page.getByText(/^Follow-up sent\./)).toBeVisible();
});

test('an open form offers the reminder only', async ({ page }) => {
  await page.goto(form(7, '/communication'));
  const card = page.getByTestId('form-messages');
  await expect(card.getByRole('button', { name: 'Send Reminder' })).toBeEnabled({
    timeout: 60_000,
  });
  await expect(card.getByRole('button', { name: 'Request Information' })).toBeDisabled();
  await expect(card.getByRole('button', { name: 'Send Receipt' })).toBeDisabled();
});

test('missing information and receipt are separate messages', async ({ page }) => {
  await page.goto(form(6, '/communication'));
  const card = page.getByTestId('form-messages');
  await expect(card.getByRole('button', { name: 'Send Reminder' })).toBeDisabled({
    timeout: 60_000,
  });
  await expect(card).toContainText('Business Formation Document');
  await page.screenshot({ path: `${shots}/messages.png`, fullPage: true });
  await card.getByRole('button', { name: 'Request Information' }).click();
  const ask = page.getByTestId('form-missing');
  await pick(page, 'Form Missing Information', 'Missing Documents Follow-Up');
  const message = ask.getByRole('textbox', { name: 'Message' });
  await expect(message).toHaveValue(/^Hello Kendra,/);
  await ask.getByRole('button', { name: 'Add What Is Still Needed' }).click();
  await expect(message).toHaveValue(/Still needed:\n• /);
  await expect(message).toHaveValue(/Business Formation Document/);
  // The client said they do not have last year's return: it is not asked for again.
  await expect(message).not.toHaveValue(/Last Year/);
  await page.screenshot({ path: `${shots}/missing.png` });
  await message.fill((await message.inputValue()).replace(/\[[^\]]+\]/g, 'Fake value'));
  await ask.getByRole('button', { name: 'Send Message' }).click();
  await expect(page.getByText('Request sent.')).toBeVisible();

  await card.getByRole('button', { name: 'Send Receipt' }).click();
  const receipt = page.getByTestId('form-receipt');
  await expect(receipt.getByLabel('Subject')).toHaveValue(/^We received your /);
  await pick(page, 'Form Receipt', 'Document Received Confirmation');
  const text = receipt.getByRole('textbox', { name: 'Message' });
  await expect(text).toHaveValue(/we received your documents/);
  await text.fill((await text.inputValue()).replace(/\[[^\]]+\]/g, 'Fake value'));
  await page.screenshot({ path: `${shots}/receipt.png` });
  await receipt.getByRole('button', { name: 'Send Message' }).click();
  await expect(page.getByText('Receipt sent.')).toBeVisible();
});
