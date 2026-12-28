import { expect, test } from '@playwright/test';
import { MOCK_IN_PERSON_REQUEST_ID } from '../../src/mocks/esign';
import { MOCK_KIOSK_PASSWORD } from '../../src/mocks/esign-extras';

// FS-C06 / FS-D01: in-person signing guides the staff member (ID check, the steps, the way back)
// and says why it can't start instead of hiding the way in. Mock data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const ID_CHECK = "I checked Taylor Sample's photo ID, and they are the person signing.";

test('FS-C06: the staff member checks the ID first, then hands over and returns', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(app(`/firm-sign/in-person/${MOCK_IN_PERSON_REQUEST_ID}`));
  // The steps, in order.
  for (const step of [
    'Check the signer’s photo ID against the name on this request.',
    'Start the signing, then hand them the device.',
    'When they are done, take the device back and type your password.',
  ]) {
    await expect(page.getByText(step.replace('’', "'"))).toBeVisible();
  }
  const start = page.getByRole('button', { name: 'Start signing with Taylor Sample' });
  await expect(start).toBeDisabled();
  await page.getByLabel(ID_CHECK).check();
  await expect(start).toBeEnabled();
  await page.getByLabel(ID_CHECK).uncheck();
  await expect(start).toBeDisabled();
  await page.getByLabel(ID_CHECK).check();
  await start.click();

  await expect(
    page.getByRole('heading', { name: 'Hand this device to Taylor Sample' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open the signing pages' })).toBeVisible();
  // Not finished yet: no "has signed" notice.
  await expect(page.getByTestId('in-person-finished')).toHaveCount(0);
  await page.getByLabel('Your password').fill(MOCK_KIOSK_PASSWORD);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page).toHaveURL(new RegExp(`/firm-sign/requests/${MOCK_IN_PERSON_REQUEST_ID}$`));
  await expect(page.getByRole('link', { name: 'Sign in person' })).toBeVisible();
});

test('FS-D01: a closed request says why in-person signing can’t start', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(app(`/firm-sign/requests/${MOCK_IN_PERSON_REQUEST_ID}`));
  await expect(page.getByRole('link', { name: 'Sign in person' })).toBeVisible();
  await expect(page.getByTestId('in-person-why')).toHaveCount(0);

  await page.getByRole('button', { name: 'Void', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Void this request' });
  await dialog.getByLabel('Reason').fill('Synthetic test void');
  await dialog.getByRole('button', { name: 'Void request' }).click();
  await expect(page.getByTestId('request-status')).toHaveText('Voided');

  // The way in stays, disabled, with the reason.
  await expect(page.getByRole('link', { name: 'Sign in person' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign in person' })).toBeDisabled();
  await expect(page.getByTestId('in-person-why')).toHaveText('This request was voided.');

  // The kiosk page says the same, with no way to start.
  await page.goto(app(`/firm-sign/in-person/${MOCK_IN_PERSON_REQUEST_ID}`));
  await expect(page.getByTestId('in-person-why')).toHaveText('This request was voided.');
  await expect(page.getByRole('button', { name: /Start signing with/ })).toHaveCount(0);
});
