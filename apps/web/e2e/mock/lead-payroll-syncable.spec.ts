// Payroll Review 3 Flow-N7, honest provider state: a payroll connection on file whose provider
// Firmivra has no connector for (Gusto, as seeded on dev and LVP) is connected but never syncable.
// The screens say so and offer no sync; a provider whose connector exists keeps N7's behavior.
// Mock mode, as an Owner: Green Leaf Café LLC (Gusto, no connector), Turner Group LLC (ADP).
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const GREEN = '0199c0f0-9c00-7000-8000-000000000001';
const RUN = '0199c0f0-9d00-7000-8000-000000000109';
const NO_CONNECTOR = "Connected · Firmivra can't sync Gusto yet (no connector)";

async function openClient(page: Page, name: string) {
  await page.goto(`${app}/payroll`);
  await page.getByPlaceholder('Search clients, business name, or EIN...').fill(name);
  await page.getByTestId('client-link').filter({ hasText: name }).click();
  await expect(page.getByTestId('stat-provider')).toBeVisible();
}

test('no connector: the card says so, never "waiting for first sync", and Sync Now is off', async ({
  page,
}) => {
  await page.goto(`${app}/payroll/clients/${GREEN}`);
  const state = page.getByTestId('provider-sync');
  await expect(state).toContainText(NO_CONNECTOR);
  await expect(state).not.toContainText('waiting for first sync');
  await expect(state).not.toContainText('last sync');
  await expect(
    page.getByTestId('stat-provider').getByRole('button', { name: 'Sync Now' }),
  ).toBeDisabled();
  // The schedule promises no sync either.
  await expect(page.getByRole('region', { name: 'Upcoming Payroll Runs' })).not.toContainText(
    /first sync pending|runs appear with the next sync/,
  );
});

test('no connector: Run/Continue Payroll stays first; Sync Completed Payroll is off and says why', async ({
  page,
}) => {
  await page.goto(`${app}/payroll/clients/${GREEN}`);
  const run = page.getByTestId('run-payroll');
  await expect(run).toBeVisible();
  // The primary (filled) button is Run/Continue Payroll, not the sync.
  await expect(run).toHaveClass(/bg-action/);
  const sync = page.getByTestId('sync-completed-payroll-header');
  await expect(sync).toBeDisabled();
  await expect(sync).not.toHaveClass(/bg-action/);
  await expect(sync).toHaveAccessibleDescription("Firmivra can't sync Gusto yet (no connector).");
  await expect(page.getByTestId('sync-blocked')).toHaveText(
    "Firmivra can't sync Gusto yet (no connector).",
  );
});

test('no connector: the run screen and the providers panel say the same', async ({ page }) => {
  await page.goto(`${app}/payroll/runs/${RUN}`);
  await expect(
    page.getByText("Gusto (Connected · Firmivra can't sync it yet (no connector))"),
  ).toBeVisible();
  await page.goto(`${app}/payroll`);
  await expect(
    page.getByTestId('card-providers').getByRole('listitem').filter({ hasText: 'Gusto' }),
  ).toContainText(NO_CONNECTOR);
});

test('no connector: the row menu greys Sync Now out with the reason', async ({ page }) => {
  await page.goto(`${app}/payroll`);
  await page.getByPlaceholder('Search clients, business name, or EIN...').fill('Green Leaf');
  await page.getByRole('button', { name: 'Actions for Green Leaf Café LLC' }).click();
  const item = page.getByRole('menuitem', { name: /Sync Now/ });
  await expect(item).toBeDisabled();
  await expect(item).toContainText("Firmivra can't sync Gusto yet (no connector).");
});

test('with a connector: Sync Completed Payroll leads and starts a sync', async ({ page }) => {
  await openClient(page, 'Turner Group');
  const sync = page.getByTestId('sync-completed-payroll-header');
  await expect(sync).toBeEnabled();
  await expect(sync).toHaveClass(/bg-action/);
  await expect(page.getByTestId('run-payroll')).not.toHaveClass(/bg-action/);
  await expect(page.getByTestId('sync-blocked')).toHaveCount(0);
  await sync.click();
  await expect(page.getByText(/^Sync started with ADP\./)).toBeVisible();
});
