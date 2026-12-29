import { expect, type Page, test } from '@playwright/test';

// Templates Review 3 M06: a request's checklist and its delivery message are two separate template
// choices, in Create Document Request and from a client's record and service. Mock mode as the
// Owner; client 1 is Jamie Sample. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const jamie = '0199b6a1-0000-7000-8000-000000000001';
const shots = 'e2e/screenshots/arfan-templates-m06';
const wide = { width: 1440, height: 1000 };

test.describe.configure({ timeout: 180_000 });

const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

test('the message comes from a message template, apart from the checklist', async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto(app('/documents/requests/new'));
  const message = page.getByTestId('message');
  // No client yet: it says why there is nothing to use.
  await expect(message).toContainText('Choose the client first to use a message template.', {
    timeout: 60_000,
  });
  await page
    .getByTestId('create-document-request')
    .getByRole('button', { name: /^Client/ })
    .click();
  await page
    .getByRole('dialog', { name: 'Choose a client' })
    .getByRole('button', { name: 'Jamie Sample' })
    .click();

  await message.getByTestId('use-template').click();
  const picker = page.getByTestId('template-picker');
  await expect(picker.getByTestId('template-list')).toContainText('Secure Document Upload Request');
  await expect(picker.getByTestId('template-list')).toContainText('Missing Documents Follow-Up');
  await expect(picker.getByTestId('template-list')).not.toContainText('Invoice Issued');
  await picker.getByRole('button', { name: 'Use Missing Documents Follow-Up' }).click();
  const review = page.getByTestId('template-review');
  await expect(review.getByTestId('review-recipient')).toContainText('Jamie Sample');
  await expect(review.getByTestId('review-channel')).toContainText('document request');
  await page.getByRole('button', { name: 'Use these words' }).click();
  await expect(message.getByTestId('message-template-note')).toContainText(
    'From “Missing Documents Follow-Up”',
  );
  await expect(page.getByLabel('Subject Line *')).not.toHaveValue(/^Action Needed|^$/);

  // The checklist is its own choice, and leaves the message as it is.
  const words = await page.getByLabel('Message *').inputValue();
  await page
    .getByLabel('Use a Checklist (Optional)')
    .selectOption({ label: 'Personal Tax Documents' });
  await expect(page.getByTestId('request-item')).toHaveCount(5);
  await expect(page.getByLabel('Message *')).toHaveValue(words);
  await page.screenshot({ path: `${shots}/create-request.png`, fullPage: true });

  // A team member never gets words written to the client.
  await page.getByRole('radio', { name: /Team Member/ }).check();
  await expect(message.getByTestId('message-template')).toBeHidden();
  await expect(page.getByLabel('Message *')).not.toHaveValue(words);
});

test('from the client’s Documents tab, both choices open the request filled in', async ({
  page,
}) => {
  await page.setViewportSize(wide);
  await page.goto(app(`/clients/${jamie}/documents`));
  await page.getByTestId('request-from-templates').click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog', { name: 'Request Documents from Templates' });
  await expect(dialog.getByRole('button', { name: 'Continue' })).toBeDisabled();
  await dialog.getByLabel('Request checklist').selectOption({ index: 1 });
  await dialog
    .getByLabel('Delivery message')
    .selectOption({ label: 'Secure Document Upload Request' });
  await page.screenshot({ path: `${shots}/client-dialog.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await noSideScroll(page);
  await page.screenshot({ path: `${shots}/client-dialog-390.png` });
  await page.setViewportSize(wide);
  await dialog.getByRole('button', { name: 'Continue' }).click();

  await expect(page).toHaveURL(/\/documents\/requests\/new\?clientId=/, { timeout: 60_000 });
  await expect(page.getByTestId('recipient')).toContainText('Jamie Sample', { timeout: 60_000 });
  await expect(page.getByTestId('request-item').first()).toBeVisible();
  await expect(page.getByTestId('message-template-note')).toContainText(
    'From “Secure Document Upload Request”',
  );
  await expect(page.getByLabel('Message *')).toHaveValue(/secure portal/);
});

test('from a service, the request is for that service', async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto(app(`/clients/${jamie}/services`));
  await page.getByRole('button', { name: 'Actions for Personal Tax' }).click({ timeout: 60_000 });
  await page.getByRole('menuitem', { name: 'Request Documents' }).click();
  const dialog = page.getByRole('dialog', { name: 'Request Documents from Templates' });
  await expect(dialog).toContainText('For Personal Tax.');
  await dialog.getByLabel('Request checklist').selectOption({ index: 1 });
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/serviceId=/, { timeout: 60_000 });
  const id = new URL(page.url()).searchParams.get('serviceId')!;
  // Jamie has two open services; this one is chosen already.
  await expect(page.getByLabel('Service *')).toHaveValue(id, { timeout: 60_000 });
  // No message chosen: the standard one stays.
  await expect(page.getByLabel('Message *')).toHaveValue(/^Hi Jamie Sample,/);
});
