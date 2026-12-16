import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test('a template lists its versions and can be duplicated', async ({ page }) => {
  await page.goto(app('/firm-sign/templates'));
  await page.getByRole('link', { name: 'Section 7216 Consent' }).click();
  const versions = page.getByTestId('template-versions').getByRole('listitem');
  await expect(versions).toHaveCount(1);
  await expect(versions.first()).toContainText('Version 1');
  await expect(versions.first()).toContainText('Current');
  // The current version can't be restored over itself.
  await expect(page.getByRole('button', { name: 'Restore' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Duplicate' }).click();
  const dialog = page.getByRole('dialog');
  const name = dialog.getByLabel('Name of the copy');
  await expect(name).toHaveValue('Copy of Section 7216 Consent');
  await name.fill('Tax Engagement Letter');
  await dialog.getByRole('button', { name: 'Duplicate' }).click();
  await expect(dialog.getByText('Another template already has this name.')).toBeVisible();
  await name.fill('Section 7216 Consent (spouse)');
  await dialog.getByLabel('Who can use it').selectOption('PRIVATE');
  await dialog.getByRole('button', { name: 'Duplicate' }).click();

  await expect(page.getByTestId('page-title')).toHaveText('Section 7216 Consent (spouse)');
  await expect(page.getByText('Only its owner')).toBeVisible();
});

test('Edit content and publish version goes through Use template to the fields step (FS-R36)', async ({
  page,
}) => {
  await page.goto(app('/firm-sign/templates'));
  await page.getByRole('link', { name: 'Section 7216 Consent' }).click();
  await page.getByRole('link', { name: 'Edit content and publish version' }).click();

  // The Use template form: the template chosen, its roles asked for, the next step said.
  await expect(page).toHaveURL(/\/firm-sign\/new\?templateId=[0-9a-f-]{36}&step=fields$/);
  await expect(page.getByTestId('page-title')).toHaveText('New signature request');
  await expect(page.getByText('Next you change its fields')).toBeVisible();
  await page.getByLabel('Client: who').selectOption('external');
  await page.getByLabel('Client: name').fill('Sam Sample');
  await page.getByLabel('Client: email').fill('sam.sample@example.com');
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page).toHaveURL(/\/firm-sign\/requests\/[0-9a-f-]+\/prepare\?step=fields$/);
});
