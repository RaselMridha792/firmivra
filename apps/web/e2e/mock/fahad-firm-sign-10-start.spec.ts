import { expect, test } from '@playwright/test';

// Firm Sign FS-R33 / FS-D02, the lead's #71 items 4 to 6 (mock mode, as an Owner): the dashboard's
// Upload Document opens the form with Upload chosen, Upload a Template says how a template is
// made, and a chosen file that can't be added is said, not dropped.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const chosen = (page: import('@playwright/test').Page, label: string) =>
  page.getByTestId('esign-start-options').getByLabel(label);

test('Upload Document starts with Upload chosen; a plain start keeps Choose from Documents', async ({
  page,
}) => {
  await page.goto(app('/firm-sign'));
  await page
    .getByRole('link', { name: /Upload Document/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/firm-sign\/new\?start=upload$/);
  await expect(chosen(page, 'Upload Document')).toBeChecked();
  await expect(page.getByTestId('esign-new-template-note')).toHaveCount(0);

  await page.goto(app('/firm-sign/new'));
  await expect(chosen(page, 'Choose from Documents')).toBeChecked();
  await page.goto(app('/firm-sign/new?start=template'));
  await expect(chosen(page, 'Use Template')).toBeChecked();
});

test('Upload a Template says how the request becomes a template', async ({ page }) => {
  await page.goto(app('/firm-sign'));
  await page
    .getByRole('link', { name: /Upload a Template/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/firm-sign\/new\?start=new-template$/);
  const note = page.getByTestId('esign-new-template-note');
  await expect(note).toContainText('Making a reusable template');
  await expect(note).toContainText('Save as template');
  await expect(chosen(page, 'Upload Document')).toBeChecked();
});

test('a chosen file that cannot be added is said, and the draft opens only when asked', async ({
  page,
}) => {
  // A document id the firm does not have: the draft is made, the file is not.
  await page.goto(app('/firm-sign/new?documentId=0199d0d0-0000-7000-8000-00000000dead'));
  await page.getByLabel('Document name').fill('Synthetic missing file');
  await page.getByRole('button', { name: 'Continue' }).click();
  const alert = page.getByTestId('file-not-added');
  await expect(alert).toContainText('The draft was made, but the chosen file was not added.');
  await expect(page).toHaveURL(/\/firm-sign\/new/);
  await alert.getByRole('button', { name: 'Continue to the draft' }).click();
  await expect(page).toHaveURL(/\/firm-sign\/requests\/[0-9a-f-]+\/prepare(\?|$)/, {
    timeout: 60_000,
  });
});
