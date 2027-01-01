// FS-N12 / FS-012: correcting a request that someone already signed. The dialog says what happens
// (the original and its signatures stay, who signs again), the revision names its original and who
// signs again, and once sent it shows what changed. Mock API, synthetic data only.
import { expect, type Page, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
/** Payroll Authorization: sent, Alex Brown signed, Jordan Brown has not. */
const PARTLY_SIGNED = '0199b6e0-0000-7000-8000-000000000004';

async function startCorrection(page: Page) {
  await page.goto(app(`/firm-sign/requests/${PARTLY_SIGNED}`));
  await expect(page.getByTestId('page-title')).toHaveText('Payroll Authorization');
  await page.getByRole('button', { name: 'Correct and resend' }).click();
  return page.getByRole('dialog', { name: 'Correct and resend' });
}

test('the dialog says the signed original stays and who signs again', async ({ page }) => {
  const dialog = await startCorrection(page);
  await expect(dialog.getByTestId('correction-scope')).toContainText(
    'every signature and its history are kept',
  );
  await expect(dialog.getByTestId('correction-resign')).toHaveText(
    'Already signed: Alex Brown. They are asked to review the corrected copy and sign it again. Everyone else signs it once.',
  );
  // A reason is required.
  await dialog.getByRole('button', { name: 'Void and make a new draft' }).click();
  await expect(dialog.getByText('Give a reason.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('request-status')).not.toHaveText('Voided');
});

test('the revision names its original and who signs again; sent, it shows what changed', async ({
  page,
}) => {
  const dialog = await startCorrection(page);
  await dialog.getByLabel('Reason').fill('Wrong pay period (test)');
  await dialog.getByRole('button', { name: 'Void and make a new draft' }).click();
  await expect(page).not.toHaveURL(new RegExp(PARTLY_SIGNED));
  await expect(page.getByTestId('request-status')).toHaveText('Draft');
  const notices = page.getByTestId('notices');
  await expect(notices).toContainText('Correction 1 of the original, which stays as it was.');
  await expect(page.getByTestId('correction-sign-again')).toHaveText(
    'Signs again (signed the original): Alex Brown.',
  );
  await expect(page.getByTestId('correction-facts')).toHaveCount(0);
  const revision = page.url();

  // Send it from the review step.
  const id = revision.split('/').pop()!;
  await page.goto(app(`/firm-sign/requests/${id}/prepare?step=review`));
  await page.getByLabel(/I checked the documents/).check();
  await page.getByRole('button', { name: 'Send for signature' }).click();
  // Sent: the page leaves the review step for the request.
  await expect(page).toHaveURL(/\/firm-sign\/requests\/[0-9a-f-]+$/);
  await page.goto(revision);
  const facts = page.getByTestId('correction-facts');
  await expect(facts).toContainText('Reason: Wrong pay period (test).');
  await expect(facts).toContainText('Changed: 0 files, 0 fields, 0 values your firm filled in.');
  await expect(facts).toContainText(/SHA-256 before: [0-9a-f]{64}\. After: [0-9a-f]{64}\./);

  // The original: voided, still signed by Alex Brown, linking to the revision.
  await page.getByRole('link', { name: 'the original' }).click();
  await expect(page.getByTestId('request-status')).toHaveText('Voided');
  await expect(page.getByRole('link', { name: 'a new request' })).toBeVisible();
});
