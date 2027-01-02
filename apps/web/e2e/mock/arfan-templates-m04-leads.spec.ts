import { expect, type Page, test } from '@playwright/test';
import { takeWords } from './template-words';

// Templates Review 3 M04: first response, follow-up, consultation invite and the welcome of a
// conversion, each from the lead record with the firm's own templates, filled in from that lead.
// Mock mode as the Owner. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/screenshots/arfan-templates-m04';
const lead = (n: number) => `0199c0c0-0a00-7000-8000-${String(n).padStart(12, '0')}`;

test.describe.configure({ timeout: 180_000 });
test.use({ viewport: { width: 1440, height: 1000 } });

async function pick(page: Page, target: string, name: string) {
  await page.locator(`[data-testid="use-template"][data-target="${target}"]`).click();
  await page
    .getByTestId('template-picker')
    .getByRole('button', { name: `Use ${name}`, exact: true })
    .click();
  await expect(page.getByTestId('review-recipient')).toContainText('@example.test');
  await takeWords(page);
}

test('first response and follow-up: the lead’s email is worded from a template', async ({
  page,
}) => {
  await page.goto(app(`/leads/${lead(1)}/communications`));
  await page
    .getByTestId('card-communications')
    .getByRole('button', { name: 'Send Email' })
    .click({ timeout: 60_000 });
  const dialog = page.getByTestId('lead-message-email');
  await pick(page, 'Lead Email', 'New Lead First Response');
  const box = dialog.getByRole('textbox', { name: 'Message' });
  await expect(box).toContainText('Thank you for contacting');
  await expect(box).not.toContainText('[Client First Name]');
  await expect(dialog).toContainText('Words from “New Lead First Response”.');
  await page.screenshot({ path: `${shots}/first-response.png` });
  // Another template replaces the words, never adds to them.
  await pick(page, 'Lead Email', 'Lead Follow-Up — No Response');
  await expect(box).toContainText('follow up on your inquiry');
  await expect(box).not.toContainText('Thank you for contacting');
  await dialog.getByLabel('Subject').fill('Following up');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog.getByTestId('message-result')).toHaveText('Email sent to 1 lead.');
});

test('a field the lead has no value for holds the words until it is replaced', async ({ page }) => {
  await page.goto(app(`/leads/${lead(1)}/communications`));
  await page
    .getByTestId('card-communications')
    .getByRole('button', { name: 'Send SMS' })
    .click({ timeout: 60_000 });
  const dialog = page.getByTestId('lead-message-sms');
  await page.locator('[data-testid="use-template"][data-target="Lead SMS"]').click();
  await page.getByRole('button', { name: 'Use Consultation Reminder', exact: true }).click();
  const review = page.getByTestId('template-review');
  await expect(review.getByRole('alert')).toContainText('[Appointment Date]');
  const use = page.getByRole('button', { name: 'Use these words' });
  await expect(use).toBeDisabled();
  await page.screenshot({ path: `${shots}/unfilled.png` });
  await review.getByLabel('Words to use').fill('Hello, shall we find a time to talk?');
  await use.click();
  await expect(dialog.getByLabel('Message')).toHaveValue('Hello, shall we find a time to talk?');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
});

test('a payment field never goes into a text: it holds the words as any unfilled one', async ({
  page,
}) => {
  await page.goto(app('/templates/new?kind=SMS'));
  await page.getByLabel('Template Name').fill('Fake balance text');
  await page.getByLabel('Message *').fill('Fake: you owe [Balance Due]. Pay: [Payment Link]');
  await page.getByTestId('save-template').click();
  await expect(page).toHaveURL(/\/templates\/[0-9a-f-]{36}\/edit/, { timeout: 60_000 });
  // Within the app, so the mock keeps the new template.
  await page.evaluate(
    (to) =>
      (
        window as unknown as { next: { router: { push: (href: string) => void } } }
      ).next.router.push(to),
    `/leads/${lead(1)}/communications`,
  );
  await page
    .getByTestId('card-communications')
    .getByRole('button', { name: 'Send SMS' })
    .click({ timeout: 60_000 });
  await page.locator('[data-testid="use-template"][data-target="Lead SMS"]').click();
  await page.getByRole('button', { name: 'Use Fake balance text', exact: true }).click();
  const review = page.getByTestId('template-review');
  await expect(review.getByRole('alert')).toContainText('[Balance Due], [Payment Link]');
  await expect(page.getByRole('button', { name: 'Use these words' })).toBeDisabled();
});

test('consultation invite: from the appointment, with its day and time', async ({ page }) => {
  await page.goto(app(`/leads/${lead(4)}/appointments`));
  await page
    .getByTestId('card-upcoming-appointments')
    .getByRole('button', { name: /^Send an invite for Consultation/ })
    .click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog', { name: 'Send Email' });
  await expect(dialog).toContainText('Invite this lead to their consultation.');
  await pick(page, 'Lead Email', 'Consultation Reminder');
  const box = dialog.getByRole('textbox', { name: 'Message' });
  await expect(box).toContainText(/on \w+day, \w+ \d+, \d{4} at \d+:\d\d [AP]M/);
  // The mock appointment has no place yet, so that field was filled by hand.
  await expect(box).toContainText('Fake value');
  await page.screenshot({ path: `${shots}/consultation-invite.png` });
});

test('conversion: the welcome goes with the portal invitation, kept across the steps', async ({
  page,
}) => {
  await page.goto(app(`/leads/${lead(4)}/convert/portal`));
  const card = page.getByTestId('convert-lead-portal-access');
  await expect(card.getByTestId('action-email')).toContainText('The standard email is sent.', {
    timeout: 60_000,
  });
  await page.locator('[data-testid="use-template"][data-target="Welcome"]').click();
  await page
    .getByTestId('template-picker')
    .getByRole('button', { name: 'Use New Client Welcome Email' })
    .click();
  await takeWords(page);
  await expect(card.getByLabel('Email subject')).toHaveValue(/^Welcome to /);
  const next = page.getByRole('button', { name: /Review & Continue/ });
  await card.getByLabel('Email subject').fill('');
  await expect(next).toBeDisabled();
  await card.getByLabel('Email subject').fill('Welcome to our firm');
  // Send later sends no email, so it asks for no words.
  await card.getByRole('radio', { name: /Send later/ }).check();
  await expect(card.getByTestId('action-email')).toHaveCount(0);
  await card.getByRole('radio', { name: /Send portal invitation/ }).check();
  await expect(card.getByLabel('Email subject')).toHaveValue('Welcome to our firm');
  await page.screenshot({ path: `${shots}/welcome.png`, fullPage: true });
  await next.click();
  await expect(page.getByTestId('review-invite-words')).toHaveText(
    'Words from “New Client Welcome Email”: Welcome to our firm',
  );
  await page.getByRole('button', { name: 'Convert to Client' }).click();
  await expect(page.getByTestId('conversion-title')).toContainText('is now a client');
  await expect(page.getByTestId('portal-access').getByTestId('invitation-line')).toBeVisible();
  await page.screenshot({ path: `${shots}/converted.png`, fullPage: true });
});
