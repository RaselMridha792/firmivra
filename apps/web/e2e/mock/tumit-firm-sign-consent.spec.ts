import { expect, type Page, test } from '@playwright/test';
import { shoot } from './firm-sign-shots';

// FS-008 / FS-N13 (mock mode): a firm that has not published its consent text can send nothing,
// every place says how to publish it, and the standard text can be published in one step. Also
// Clients R24: Firm Sign opens with the plain header every page has.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const noConsent = (page: Page) =>
  page.addInitScript(() => sessionStorage.setItem('mock-esign-consent', 'none'));

test('the send is blocked with a link, until the standard text is published', async ({ page }) => {
  await noConsent(page);
  await page.goto(app('/firm-sign/bulk'));
  const notice = page.getByTestId('consent-notice');
  await expect(notice).toContainText('Nothing can be sent yet');
  await shoot(page, 'fs-consent-bulk');
  await notice.getByRole('link', { name: 'Publish it in Signing Settings' }).click();
  await expect(page).toHaveURL(/\/firm-sign\/settings$/);
  await expect(page.getByLabel('Consent text')).toHaveValue(/^## Consent to sign electronically/);
  await shoot(page, 'fs-consent-settings');
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish this consent text?' });
  await dialog.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByTestId('consent-text')).toContainText('Consent to sign electronically');
  await page.goBack();
  await expect(page.getByTestId('page-title')).toHaveText('Bulk send');
  await expect(page.getByTestId('consent-notice')).toHaveCount(0);
});

test('the review step lists the missing consent text', async ({ page }) => {
  await noConsent(page);
  await page.goto(app('/firm-sign/new'));
  await page.getByLabel('Document name').fill('Synthetic without consent');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/prepare$/);
  await page.goto(`${page.url()}?step=review`);
  const item = page
    .getByTestId('readiness')
    .getByRole('listitem')
    .filter({ hasText: 'has not published its consent text' });
  await expect(item.getByTestId('publish-consent')).toHaveAttribute('href', '/firm-sign/settings');
  await shoot(page, 'fs-consent-review');
});

test('Firm Sign has the plain header: a title and one line, no banner or slogan', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/firm-sign'));
  const header = page.getByTestId('firm-sign-dashboard').locator('header');
  await expect(header).toHaveText('Firm SignCreate, send and track documents for e-signature.');
  await expect(page.getByText('All in One Place')).toHaveCount(0);
  await shoot(page, 'fs-plain-header');
});
