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

test('M09: an agreement with a field nothing fills says why, and the standard email still goes', async ({
  page,
}) => {
  await page.goto(app('/templates/library/engagement-agreement'));
  await page
    .getByTestId('library-table')
    .getByRole('link', { name: 'Sample Engagement Agreement', exact: true })
    .first()
    .click({ timeout: 60_000 });
  await page
    .getByTestId('editor-main')
    .locator('[contenteditable="true"]')
    .fill('Your agreement for [Service Name] is ready. Sign it here: [Signature Link].');
  await page.getByTestId('save-template').click();
  await expect(page.getByText('Template saved.').filter({ visible: true })).toBeVisible();
  await page.goBack();
  await page.getByRole('link', { name: 'Use in Firm Sign Sample Engagement Agreement' }).click();
  await page
    .getByLabel('Client', { exact: true })
    .selectOption({ label: 'Jamie Sample' }, { timeout: 60_000 });

  // No service chosen: the reason is shown, and nothing was made.
  await page.getByRole('button', { name: 'Continue' }).click();
  const problem = page.getByTestId('agreement-problem');
  await expect(problem).toContainText('The agreement has no value for [Service Name].');
  await expect(problem).not.toContainText('[Signature Link]');
  await expect(page).toHaveURL(/\/firm-sign\/new/);

  await problem.getByRole('button', { name: 'Use the standard email instead' }).click();
  await expect(page).toHaveURL(/\/firm-sign\/requests\/[0-9a-f-]+\/prepare/, { timeout: 60_000 });
});
