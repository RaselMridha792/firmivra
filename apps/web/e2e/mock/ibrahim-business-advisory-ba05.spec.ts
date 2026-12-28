import { expect, test } from '@playwright/test';

// Business Advisory Review 3 BA-05 (Packages and recommendations), in mock mode as the Owner
// (mocks/business-advisory.ts): the Recommendation search offers the firm's matching Business
// Development services and packages to choose, and a typed one still saves; a service added to a
// client takes one of the packages that include it, shown on Services & Deliverables.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const MARCUS = '0199c0f1-a200-7000-8000-000000000001';

test('BA-05: the Recommendation search offers catalog matches to choose, and keeps a custom one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app(`/business-advisory/clients/${MARCUS}/recommendations`));
  await page.getByRole('button', { name: 'Add Recommendation' }).first().click({ timeout: 60_000 });
  const dialog = page.getByTestId('add-recommendation');
  const field = dialog.getByLabel('Recommendation', { exact: true });
  await field.fill('growth');
  const matches = dialog.getByTestId('catalog-matches');
  // A service and the package that includes it, from Services & Pricing.
  await expect(matches.getByRole('button', { name: 'Use Growth Strategy' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(matches.getByRole('button', { name: 'Use Growth Advisory' })).toContainText(
    'Package: Business Planning, Growth Strategy, Financial Analysis',
  );
  await matches.getByRole('button', { name: 'Use Growth Strategy' }).click();
  await expect(field).toHaveValue('Growth Strategy');
  await expect(dialog.getByLabel('Category', { exact: true })).toHaveValue('Growth Strategy');
  await expect(matches).toHaveCount(0);

  // Words that match nothing are the recommendation as typed.
  await field.fill('Succession readiness review (fake)');
  await expect(matches).toHaveCount(0);
  await page.getByRole('button', { name: 'Add Recommendation' }).last().click();
  await expect(page.getByText('Succession readiness review (fake)').first()).toBeVisible();
});

test('BA-05: a service added to a client takes an eligible package, shown on Services & Deliverables', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app(`/business-advisory/clients/${MARCUS}`));
  await page.getByRole('button', { name: 'Edit Client' }).click({ timeout: 60_000 });
  const dialog = page.getByTestId('edit-client');
  await dialog.getByLabel('Add a service').selectOption({ label: 'Business Planning' });
  // Only the packages that include the service are offered.
  const pkg = dialog.getByLabel('Package', { exact: true });
  await expect(pkg.locator('option')).toHaveText(['No package', 'Growth Advisory']);
  await pkg.selectOption('Growth Advisory');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  const row = dialog.getByTestId('client-services').getByRole('listitem').filter({
    hasText: 'Business Planning',
  });
  await expect(row).toContainText('Additional · Growth Advisory');
  // Under way, it is on Services & Deliverables with its package.
  await row.getByLabel('Status of Business Planning').selectOption('IN_PROGRESS');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('tab', { name: 'Services & Deliverables' }).click();
  await expect(
    page
      .getByTestId('deliverables-in-progress')
      .getByRole('row')
      .filter({ hasText: 'Business Planning' }),
  ).toContainText('Growth Advisory', { timeout: 60_000 });
});
