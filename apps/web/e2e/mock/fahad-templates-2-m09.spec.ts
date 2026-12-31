import { expect, test } from '@playwright/test';

// Templates M09, in mock mode: Use in Firm Sign on an approved Engagement Agreement opens a new
// Firm Sign request from the linked Firm Sign template. The page says the email comes from the
// agreement; staff choose the client and who signs, then the draft's Settings carry the
// agreement's words (still editable) for review before anything is sent.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
test.use({ viewport: { width: 1440, height: 1000 } });

test('M09: an approved agreement opens a Firm Sign draft that carries its words', async ({
  page,
}) => {
  await page.goto(app('/templates/library/engagement-agreement'));
  await expect(page.getByTestId('library-page')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('link', { name: 'Use in Firm Sign Sample Engagement Agreement' }).click();
  await expect(page).toHaveURL(/\/firm-sign\/new\?templateId=.+&agreement=.+/);

  await expect(page.getByTestId('agreement-note')).toContainText(
    'The email to the signers comes from the agreement “Sample Engagement Agreement”',
    { timeout: 60_000 },
  );
  await page.getByLabel('Client', { exact: true }).selectOption({ label: 'Jamie Sample' });
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/firm-sign\/requests\/[0-9a-f-]+\/prepare/, { timeout: 60_000 });

  const id = /requests\/([0-9a-f-]+)\/prepare/.exec(page.url())![1];
  await page.goto(app(`/firm-sign/requests/${id}/prepare?step=settings`));
  // Filled for the client (Jamie), and still editable here.
  const message = page.getByRole('textbox', { name: 'Message', exact: true }).first();
  await expect(message).toHaveValue(
    /^Hi Jamie,[\s\S]*This engagement agreement is ready for signature\./,
    { timeout: 60_000 },
  );
});

test('M09: choosing another Firm Sign template drops the agreement', async ({ page }) => {
  await page.goto(app('/templates/library/engagement-agreement'));
  await page
    .getByRole('link', { name: 'Use in Firm Sign Sample Engagement Agreement' })
    .click({ timeout: 60_000 });
  await expect(page.getByTestId('agreement-note')).toBeVisible({ timeout: 60_000 });
  await page
    .getByRole('radio', { name: /Upload/ })
    .first()
    .check();
  await expect(page.getByTestId('agreement-note')).toBeHidden();
});
