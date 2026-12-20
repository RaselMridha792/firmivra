import { expect, test } from '@playwright/test';
import { LOGO_ERRORS } from '@firmivra/types';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.use({ viewport: { width: 1440, height: 1000 } });

test('business entities: add, edit, archive and restore separate invoice identities', async ({
  page,
}) => {
  await page.goto(app('/services-pricing/entities'));
  const card = page.getByTestId('business-entities-card');
  await expect(card).toContainText('Payment accounts stay with the firm.', { timeout: 60_000 });
  await expect(page.getByTestId('business-entity-row')).toHaveCount(2);
  const initial = page.locator('[data-testid="business-entity-row"]').filter({
    hasText: 'Firmivra Accounting LLC',
  });
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGNkYPj/n4EIwDiqEAAqEAEA9xMPUgAAAABJRU5ErkJggg==',
    'base64',
  );
  await page.getByLabel('Upload dark logo for Firmivra Accounting LLC').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('not a logo'),
  });
  await expect(page.getByText(LOGO_ERRORS.LOGO_WRONG_TYPE)).toBeVisible();
  await page
    .getByLabel('Upload dark logo for Firmivra Accounting LLC')
    .setInputFiles({ name: 'firm-logo.png', mimeType: 'image/png', buffer: png });
  await expect(initial).toContainText('Dark logo uploaded');
  await page
    .getByLabel('Upload light logo for Firmivra Accounting LLC')
    .setInputFiles({ name: 'firm-logo-light.png', mimeType: 'image/png', buffer: png });
  await expect(initial).toContainText('Light logo uploaded');
  await page.screenshot({
    path: 'e2e/mock/tumit-screenshots/services-pricing/business-entities-desktop.png',
    fullPage: true,
  });
  await initial.getByRole('button', { name: 'Remove dark logo' }).click();
  await expect(initial).toContainText('Dark logo not set');

  await page.getByTestId('add-business-entity').click();
  await page.getByTestId('entity-legal-name').fill('Northstar Advisory LLC');
  await page.getByLabel('Address Line 1').fill('100 Harbor Street');
  await page.getByLabel('City').fill('Boston');
  await page.getByLabel('State / Region').fill('MA');
  await page.getByLabel('Postal Code').fill('02110');
  await page.getByLabel('Default for new services').click();
  await page.getByTestId('save-business-entity').click();
  const row = page.locator('[data-testid="business-entity-row"]').filter({
    hasText: 'Northstar Advisory LLC',
  });
  await expect(row).toContainText('100 Harbor Street');
  await expect(row).toContainText('Default for new services');
  await expect(page.getByTestId('business-entity-row')).toHaveCount(3);

  await row.getByRole('button', { name: 'Edit Northstar Advisory LLC' }).click();
  await page.getByTestId('entity-legal-name').fill('Northstar Consulting LLC');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  const updated = page.locator('[data-testid="business-entity-row"]').filter({
    hasText: 'Northstar Consulting LLC',
  });
  await expect(updated).toContainText('Boston');
  await updated.getByRole('button', { name: 'Archive' }).click();
  await expect(updated).toContainText('Archived');
  await updated.getByRole('button', { name: 'Restore' }).click();
  await expect(updated).toContainText('Active');
  await page.reload();
  await expect(
    page
      .locator('[data-testid="business-entity-row"]')
      .filter({ hasText: 'Northstar Consulting LLC' }),
  ).toContainText('Active');
  await page.goto(app('/services-pricing'));
  await page.goBack();
  await expect(page).toHaveURL(/\/services-pricing\/entities$/);
  await expect(page.getByTestId('business-entity-list')).toBeVisible();
});

test('business entities: service selector and entity cards fit a 390px viewport', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app('/services-pricing/entities'));
  await expect(page.getByTestId('business-entity-list')).toBeVisible({ timeout: 60_000 });
  const widths = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(widths.page).toBeLessThanOrEqual(widths.viewport);
  await page.screenshot({
    path: 'e2e/mock/tumit-screenshots/services-pricing/business-entities-mobile.png',
    fullPage: true,
  });

  await page.goto(app('/services-pricing/new'));
  const selector = page.getByTestId('service-invoice-entity');
  await expect(selector).toBeVisible({ timeout: 60_000 });
  await expect(selector).toContainText('Firmivra Advisory LLC');
  await expect(selector).toContainText('Firmivra Accounting LLC');
  const defaultOption = selector.locator('option').filter({ hasText: 'Default' });
  await expect(defaultOption).toHaveCount(1);
  const defaultEntityId = await defaultOption.getAttribute('value');
  expect(defaultEntityId).toBeTruthy();
  await expect(selector).toHaveValue(defaultEntityId!);
  await selector.selectOption('');
  await expect(selector).toHaveValue('');
});
