// Payroll Review 3 Flow-N7 (firmivra-team #92): completed payroll sync.
// - "Auto-sync Completed Payrolls" is a per-connection switch on the Connected Payroll Providers
//   panel (off = manual), shown on each client of that connection and in its Settings.
// - Provider states are distinct: Draft, Sent to provider and Provider-confirmed.
// - Gusto has no connector (as on dev): its setting is kept and the panel says nothing syncs.
// Mock mode. The mock keeps its data in the page, so checks after a change navigate in the app
// instead of reloading. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const TURNER = '0199c0f0-9c00-7000-8000-000000000002';

/** The Connected Payroll Providers panel's row of one provider. */
async function providerRow(page: Page, name: string) {
  await page.goto(`${app}/payroll`);
  const panel = page.getByRole('region', { name: 'Connected Payroll Providers' });
  const row = panel.getByTestId('provider-row').filter({ hasText: name });
  await expect(row).toHaveCount(1, { timeout: 60_000 });
  return row;
}

test('N7: each connection has its own Auto-sync Completed Payrolls; Gusto says nothing syncs without a connector', async ({
  page,
}) => {
  const gusto = await providerRow(page, 'Gusto');
  await expect(
    gusto.getByRole('switch', { name: 'Auto-sync Completed Payrolls for Gusto' }),
  ).toHaveAttribute('aria-checked', 'true');
  await expect(gusto.getByTestId('payroll-auto-sync')).toContainText(
    "On: Firmivra can't sync Gusto yet (no connector), so nothing syncs until it has one.",
  );
  await expect(gusto.getByTestId('payroll-auto-sync')).not.toContainText('on a schedule');

  const panel = page.getByRole('region', { name: 'Connected Payroll Providers' });
  const adp = panel.getByTestId('provider-row').filter({ hasText: 'ADP' });
  const adpSwitch = adp.getByRole('switch', { name: 'Auto-sync Completed Payrolls for ADP' });
  await expect(adpSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(adp.getByTestId('payroll-auto-sync')).toContainText(
    'Off (manual): staff sync completed payrolls with Sync Completed Payroll.',
  );
  await adpSwitch.click();
  await expect(page.getByText('Auto-sync Completed Payrolls is on for ADP.')).toBeVisible();
  await expect(adpSwitch).toHaveAttribute('aria-checked', 'true');
  // ADP has synced: the schedule is real.
  await expect(adp.getByTestId('payroll-auto-sync')).toContainText(
    'On: Firmivra pulls each completed payroll from ADP on a schedule.',
  );
  // Gusto's connection is a different one: unchanged.
  await expect(
    gusto.getByRole('switch', { name: 'Auto-sync Completed Payrolls for Gusto' }),
  ).toHaveAttribute('aria-checked', 'true');

  // A client on the ADP connection shows it, and its Settings turn it back off (manual).
  await page.getByTestId('client-link').filter({ hasText: 'Turner Group LLC' }).click();
  await expect(page).toHaveURL(new RegExp(`/payroll/clients/${TURNER}`));
  await expect(page.getByTestId('provider-auto-sync')).toHaveText(
    'Auto-sync Completed Payrolls: On',
  );
  await page.getByRole('tab', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('region', { name: 'Completed Payroll Sync' });
  const clientSwitch = settings.getByRole('switch', {
    name: 'Auto-sync Completed Payrolls for ADP',
  });
  await expect(clientSwitch).toHaveAttribute('aria-checked', 'true');
  await clientSwitch.click();
  await expect(
    page.getByText('Auto-sync Completed Payrolls is off for ADP: sync by hand.'),
  ).toBeVisible();
  await expect(clientSwitch).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(page.getByTestId('provider-auto-sync')).toHaveText(
    'Auto-sync Completed Payrolls: Off (manual)',
  );
  // A provider that syncs: Sync Completed Payroll leads, not Run Payroll.
  await expect(page.getByTestId('sync-completed-payroll-header')).toBeEnabled();
});

test('N7: on before the first sync, it waits for that sync and claims no schedule', async ({
  page,
}) => {
  const books = await providerRow(page, 'QuickBooks Payroll');
  const toggle = books.getByRole('switch', {
    name: 'Auto-sync Completed Payrolls for QuickBooks Payroll',
  });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  const setting = books.getByTestId('payroll-auto-sync');
  await expect(setting).toContainText(
    'On: waiting for the first sync from QuickBooks Payroll. The schedule starts after it.',
  );
  await expect(setting).not.toContainText('on a schedule');
});

test('N7: Staff see the setting, disabled with the reason, on the panel and in Settings', async ({
  page,
}) => {
  await page.addInitScript(() => window.sessionStorage.setItem('fv-mock-role', 'STAFF'));
  const reason = 'Only an Owner or Admin can change this.';
  const adp = await providerRow(page, 'ADP');
  const adpSwitch = adp.getByRole('switch', { name: 'Auto-sync Completed Payrolls for ADP' });
  await expect(adpSwitch).toBeDisabled();
  await expect(adpSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(adpSwitch).toHaveAccessibleDescription(reason);

  await page.goto(`${app}/payroll/clients/${TURNER}?tab=settings`);
  const settings = page.getByRole('region', { name: 'Completed Payroll Sync' });
  const clientSwitch = settings.getByRole('switch', {
    name: 'Auto-sync Completed Payrolls for ADP',
  });
  await expect(clientSwitch).toBeDisabled({ timeout: 60_000 });
  await expect(clientSwitch).toHaveAccessibleDescription(reason);
});

test('N7: Payroll Runs show Draft, Sent to provider and Provider-confirmed apart', async ({
  page,
}) => {
  await page.goto(`${app}/payroll/clients/${TURNER}?tab=runs`);
  const runs = page.getByTestId('tab-runs');
  const rowsWith = (status: string) =>
    runs.getByRole('row').filter({ has: page.getByText(status, { exact: true }) });
  await expect(rowsWith('Submitted')).not.toHaveCount(0, { timeout: 60_000 });
  // Each Firmivra status with its own provider state, never one for another.
  for (const [status, state] of [
    ['Not Started', 'Draft'],
    ['Submitted', 'Sent to provider'],
    ['Completed', 'Provider-confirmed'],
  ] as const) {
    const rows = rowsWith(status);
    await expect(rows).not.toHaveCount(0);
    for (const row of await rows.all()) {
      await expect(row.getByTestId('provider-state')).toHaveText(state);
    }
  }
});

test.describe('on a 390 px phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // The long status ("Connected · Firmivra can't sync Gusto yet (no connector)") wraps under the
  // name instead of cutting it short; the client count and the status stay readable too.
  test('N7: each provider name shows in full beside its client count and status', async ({
    page,
  }) => {
    const gusto = await providerRow(page, 'Gusto');
    await expect(gusto.getByText("Connected · Firmivra can't sync Gusto yet")).toBeVisible();
    const rows = page
      .getByRole('region', { name: 'Connected Payroll Providers' })
      .getByTestId('provider-row');
    for (const row of await rows.all()) {
      const name = row.getByTestId('provider-name');
      await expect(name).toBeVisible();
      const cut = await name.evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(cut, `${await name.textContent()} is cut off`).toBe(false);
      await expect(row.getByText(/clients? chose it$/)).toBeVisible();
    }
    await expect(gusto.getByTestId('provider-name')).toHaveText('Gusto');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(wide).toBeLessThanOrEqual(390);
  });
});
