// Octavia's Integrations Review 3 (issue #68): R02 the Connected card says how many tools a
// finished sync shows are syncing; R04 every connection says Live or Test and the breadcrumb goes
// back to that environment; R12 Disconnect says what stops and what stays. Mock mode, as an
// Owner. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';
import { IntegrationEnvironment, IntegrationTab } from '@firmivra/types';
import { integrationOverviewFixture } from '../../src/mocks/integrations';
import {
  integrationManageFixture,
  MANAGE_INTEGRATION_ID,
} from '../../src/mocks/integrations-manage';
import { setupFixture } from '../../src/mocks/integrations-connect';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;

async function mockConnection(page: Page, environment: 'LIVE' | 'TEST' = 'LIVE') {
  await page.route(
    `**/api/v1/business/integrations/connections/${MANAGE_INTEGRATION_ID}**`,
    (route) => route.fulfill({ json: { ...integrationManageFixture(), environment } }),
  );
}

/** The overview API, served by route as the other Integrations specs do. */
async function mockOverview(page: Page) {
  await page.route('**/api/v1/business/integrations**', (route) => {
    const u = new URL(route.request().url());
    const result = integrationOverviewFixture({
      tab: IntegrationTab.parse(u.searchParams.get('tab') ?? 'all'),
      environment: IntegrationEnvironment.parse(u.searchParams.get('environment') ?? 'LIVE'),
      search: '',
    });
    if (u.pathname.endsWith('/activity'))
      return route.fulfill({
        json: { items: result.recent, page: 1, pageSize: 25, total: result.recent.length },
      });
    return route.fulfill({ json: result });
  });
}

test('R02 and R04: the Connected card says what syncs, and each connection says Live', async ({
  page,
}) => {
  await mockOverview(page);
  await page.goto(`${app}/integrations`);
  const connected = page.getByRole('region', { name: 'Integration summary' });
  await expect(connected).toContainText(/\d+ actively syncing|None has synced yet/, {
    timeout: 60_000,
  });
  await expect(connected).not.toContainText('Tools actively syncing');
  const cards = page.getByTestId('integration-card');
  const live = cards.filter({ has: page.getByTestId('live-badge') });
  await expect(live.first()).toBeVisible();
  await expect(live.first().getByTestId('test-badge')).toHaveCount(0);
});

test('R04: a Test connection says Test mode, and its breadcrumb returns to Test', async ({
  page,
}) => {
  await mockConnection(page, 'TEST');
  await page.goto(`${app}/integrations/${MANAGE_INTEGRATION_ID}`);
  await expect(page.getByText('Test mode')).toBeVisible({ timeout: 60_000 });
  await expect(
    page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByRole('link', { name: 'Integrations' }),
  ).toHaveAttribute('href', '/integrations?environment=TEST');
});

test('R04 and R12: a Live connection says Live mode; Disconnect says what stops and stays', async ({
  page,
}) => {
  await mockConnection(page, 'LIVE');
  await page.goto(`${app}/integrations/${MANAGE_INTEGRATION_ID}`);
  await expect(page.getByText('Live mode')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('disconnect-stops')).toContainText(
    'The automatic sync (every 60 minutes) and Sync Now stop.',
  );
  await expect(dialog.getByTestId('disconnect-stops')).toContainText('These objects stop syncing:');
  await expect(dialog.getByTestId('disconnect-outcome')).toContainText('Records already imported');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});

test('R03: setup Cancel drops unsaved choices; Save as Draft keeps them, labelled Draft', async ({
  page,
}) => {
  // The setup API, served by route as the other setup specs do.
  await page.route('**/api/v1/business/integrations/**', (route) =>
    route.fulfill({ json: setupFixture('data') }),
  );
  await page.goto(`${app}/integrations/microsoft365/connect`);
  const draft = page.getByTestId('setup-draft-label');
  const save = page.getByTestId('setup-save-draft');
  await expect(save).toBeVisible({ timeout: 60_000 });
  await expect(draft).toHaveCount(0);
  const boxes = page.getByRole('checkbox');
  const first = boxes.first();
  const was = await first.isChecked();
  await first.click();
  await page.getByTestId('setup-cancel').click();
  await page.goto(`${app}/integrations/microsoft365/connect`);
  await expect(page.getByRole('checkbox').first()).toBeChecked({ checked: was });
  await expect(draft).toHaveCount(0);
  await page.getByRole('checkbox').first().click();
  await page.getByTestId('setup-save-draft').click();
  await page.goto(`${app}/integrations/microsoft365/connect`);
  await expect(page.getByRole('checkbox').first()).toBeChecked({ checked: !was });
  await expect(draft).toContainText('Draft');
});

test.describe('R09: Help opens on hover, on keyboard focus (no Enter) and on a tap', () => {
  test('hover and keyboard focus', async ({ page }) => {
    await mockOverview(page);
    await page.goto(`${app}/integrations`);
    const help = page.getByRole('button', { name: /^About / }).first();
    await expect(help).toBeVisible({ timeout: 60_000 });
    const tip = page.getByTestId('help-tip');
    // Mouse: hovering shows it, moving away hides it.
    await help.hover();
    await expect(tip).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(tip).toHaveCount(0);
    // Keyboard: focus alone shows it (no Enter); Escape closes it; the name stays descriptive.
    await help.focus();
    await expect(tip).toBeVisible();
    await expect(help).toHaveAccessibleName(/^About .+/);
    await page.keyboard.press('Escape');
    await expect(tip).toHaveCount(0);
  });

  test.describe('on a phone', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    test('a tap opens it and a second tap closes it', async ({ page }) => {
      await mockOverview(page);
      await page.goto(`${app}/integrations`);
      const help = page.getByRole('button', { name: /^About / }).first();
      await expect(help).toBeVisible({ timeout: 60_000 });
      await help.tap();
      await expect(page.getByTestId('help-tip')).toBeVisible();
      await help.tap();
      await expect(page.getByTestId('help-tip')).toHaveCount(0);
    });
  });
});

test('R05: a never-synced connection reviews its first sync and starts it only on confirmation', async ({
  page,
}) => {
  const fresh = integrationManageFixture();
  const never = {
    ...fresh,
    lastSyncAt: null,
    nextSyncAt: null,
    health: { ...fresh.health, lastSuccessAt: null, lastAttemptAt: null },
  };
  let syncs = 0;
  await page.route(
    `**/api/v1/business/integrations/connections/${MANAGE_INTEGRATION_ID}**`,
    (route) => {
      if (route.request().url().endsWith('/sync')) {
        syncs += 1;
        return route.fulfill({ json: fresh.recentRuns[0] });
      }
      return route.fulfill({ json: never });
    },
  );
  await page.goto(`${app}/integrations/${MANAGE_INTEGRATION_ID}`);
  const run = page.getByRole('button', { name: 'Run First Sync' }).first();
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  const dialog = page.getByRole('dialog', { name: 'Run First Sync' });
  const facts = dialog.getByTestId('first-sync-facts');
  for (const label of [
    'Environment',
    'Source',
    'Destination',
    'Objects',
    'Direction',
    'Schedule after this sync',
  ])
    await expect(facts).toContainText(label);
  await expect(dialog.getByTestId('first-sync-impact')).toContainText(/nothing is deleted/i);
  // Cancel starts nothing.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(syncs).toBe(0);
  await run.click();
  await dialog.getByTestId('first-sync-start').click();
  await expect.poll(() => syncs).toBe(1);
});
