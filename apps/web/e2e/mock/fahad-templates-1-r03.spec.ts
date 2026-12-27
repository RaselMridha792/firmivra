import { expect, test } from '@playwright/test';

// R3-R03: before a template's words are used for a client, the screen shows who they go to, how
// they go out and exactly what they say; staff edit that copy only (the template is not
// changed). A text message never carries a sensitive field. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
test.use({ viewport: { width: 1440, height: 1000 } });

test('R3-R03: the words are reviewed with recipient and channel, and only this copy is edited', async ({
  page,
}) => {
  await page.goto(app('/invoices/new'));
  await page.locator('[data-testid="use-template"][data-target="Notes to Client"]').click();
  await page
    .getByTestId('template-picker')
    .getByRole('button', { name: 'Use Invoice Issued' })
    .click();
  const review = page.getByTestId('template-review');
  await expect(review.getByTestId('review-channel')).toHaveText(
    'Notes to Client, on the invoice the client receives',
  );
  // No client chosen yet: it says the values are samples, never a made-up person as the recipient.
  await expect(review.getByTestId('review-recipient')).toContainText('No client chosen yet');
  const words = review.getByLabel('Words to use');
  await expect(words).not.toHaveValue('');
  await words.fill('Thanks for your business. Synthetic note for this invoice only.');
  await page.getByRole('button', { name: 'Use these words' }).click();
  await expect(page.getByLabel('Notes to Client', { exact: true })).toHaveValue(
    'Thanks for your business. Synthetic note for this invoice only.',
  );

  // Back returns to the list without filling anything.
  await page.locator('[data-testid="use-template"][data-target="Notes to Client"]').click();
  await page
    .getByTestId('template-picker')
    .getByRole('button', { name: 'Use Invoice Issued' })
    .click();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByTestId('template-picker')).toBeVisible();

  // The master template keeps its own words.
  await page.goto(app('/templates/library/invoice-payment'));
  await page.getByRole('link', { name: 'Invoice Issued' }).first().click();
  await expect(page.getByText('Synthetic note for this invoice only.')).toHaveCount(0);
});

test('R3-R03: a text message keeps a sensitive field out and says so', async ({ page }) => {
  await page.goto(app('/templates/library/sms'));
  await page
    .getByTestId('library-table')
    .getByRole('link', { name: 'Missing Documents Text' })
    .first()
    .click();
  await expect(page.getByTestId('template-editor')).toBeVisible();
  const body = page
    .getByTestId('editor-main')
    .locator('textarea, [contenteditable="true"]')
    .first();
  await body.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Balance: [Balance Due]');
  await page.getByRole('button', { name: 'Preview Template' }).click();
  const dialog = page.getByTestId('preview-dialog');
  await expect(dialog.getByTestId('withheld')).toContainText('Kept out of texts: [Balance Due]');
  await expect(dialog).not.toContainText('$450.00');
});
