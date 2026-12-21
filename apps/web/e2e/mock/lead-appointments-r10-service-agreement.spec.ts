import { expect, test } from '@playwright/test';

// Appointments Review 4 (R10): each service can turn its client agreement off. Add / Edit Service
// has a Client Agreement panel: on (the default) lists the agreements clients sign, with a link
// to Settings > Legal to upload or write one, and an amber warning when none is published; off
// says clients submit this service's intake without signing, and the choice is saved
// (agreementOff). Mock data is synthetic.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const id = '0199c0e0-0a00-7000-8000-000000000001';
test.use({ viewport: { width: 1440, height: 1000 } });

test('Edit Service: the warning shows while signing is on with nothing published, hides when off, and off is saved', async ({
  page,
}) => {
  // The agreements mock starts with no agreement at all.
  await page.addInitScript(() => window.sessionStorage.setItem('fv-mock-empty', 'agreements'));
  await page.goto(app(`/services-pricing/${id}/edit`));
  await expect(page.getByTestId('service-name')).toHaveValue('Personal Tax Preparation', {
    timeout: 60_000,
  });
  const panel = page.getByTestId('panel-client-agreement');
  await expect(panel).toBeVisible();
  const on = panel.getByRole('radio', {
    name: "Clients sign an agreement when they submit this service's intake",
  });
  const off = panel.getByRole('radio', {
    name: "Off: clients submit this service's intake without signing",
  });
  await expect(on).toBeChecked();
  const warning = panel.getByTestId('service-agreement-warning');
  await expect(warning).toContainText(
    "Signing is on, but there's no published agreement for this service.",
  );
  await expect(panel.getByTestId('service-agreement-legal-link')).toHaveAttribute(
    'href',
    '/settings/legal?tab=agreements',
  );

  await off.check();
  await expect(warning).toHaveCount(0);
  await expect(panel.getByTestId('service-agreement-off-note')).toHaveText(
    "Clients submit this service's intake without signing.",
  );
  await expect(panel.getByTestId('service-agreement-legal-link')).toHaveCount(0);

  await page.getByTestId('save-changes').click();
  await expect(page).toHaveURL(/\/services-pricing$/);
  const row = page.getByRole('row').filter({ hasText: 'Personal Tax Preparation' });
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByTestId('service-name')).toHaveValue('Personal Tax Preparation');
  await expect(
    page.getByTestId('panel-client-agreement').getByRole('radio', { name: /^Off/ }),
  ).toBeChecked();
  await expect(page.getByTestId('service-agreement-warning')).toHaveCount(0);

  // Back on: the warning comes back.
  await page
    .getByTestId('panel-client-agreement')
    .getByRole('radio', { name: /^Clients sign/ })
    .check();
  await expect(page.getByTestId('service-agreement-warning')).toBeVisible();
});

test('Edit Service: with a published firm-wide agreement it is listed and there is no warning', async ({
  page,
}) => {
  await page.goto(app(`/services-pricing/${id}/edit`));
  const panel = page.getByTestId('panel-client-agreement');
  await expect(panel.getByTestId('service-agreement-list')).toContainText(
    'Client Intake Agreement (sample) (version 2)',
    { timeout: 60_000 },
  );
  await expect(panel.getByTestId('service-agreement-warning')).toHaveCount(0);
});

test('Add Service: signing is on by default', async ({ page }) => {
  await page.goto(app('/services-pricing/new'));
  const panel = page.getByTestId('panel-client-agreement');
  await expect(panel.getByRole('radio', { name: /^Clients sign/ })).toBeChecked({
    timeout: 60_000,
  });
  await expect(panel.getByRole('radio', { name: /^Off/ })).not.toBeChecked();
});

test('Settings > Legal opens the Intake agreements tab from the editor link', async ({ page }) => {
  await page.goto(app('/settings/legal?tab=agreements'));
  await expect(page.getByRole('tab', { name: 'Intake agreements' })).toHaveAttribute(
    'aria-selected',
    'true',
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('agreement').first()).toBeVisible();
});
