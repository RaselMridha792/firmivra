import { expect, test, type Page } from '@playwright/test';
import {
  integrationManageFixture,
  integrationPreviewFixture,
  MANAGE_INTEGRATION_ID,
} from '../../src/mocks/integrations-manage';

// Integrations Review 3 (R10, P07, I-UA06): before the first sync, its review shows what the sync
// would do, counted by the provider's connector: records to add, update and skip and possible
// duplicates, per object and in total. The preview only reads; the sync starts only on Start
// First Sync. Mock mode, as an Owner; the firm API is answered with synthetic contract fixtures.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/integrations/${MANAGE_INTEGRATION_ID}`;

const UNMATCHED =
  'This company is not matched to one payroll client. Open the payroll client this company belongs to and choose Sync Completed Payroll there.';

/** A connection that has never synced, so its first sync opens the review. */
function neverSynced() {
  const fresh = integrationManageFixture();
  return {
    ...fresh,
    lastSyncAt: null,
    nextSyncAt: null,
    health: { ...fresh.health, lastSuccessAt: null, lastAttemptAt: null },
  };
}

async function serve(
  page: Page,
  preview: 'counts' | 'unsupported' | 'unmatched',
  detail: object = neverSynced(),
) {
  const writes: string[] = [];
  let previews = 0;
  await page.route(
    `**/api/v1/business/integrations/connections/${MANAGE_INTEGRATION_ID}**`,
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() !== 'GET') writes.push(path);
      if (path.endsWith('/preview')) {
        previews += 1;
        return preview === 'counts'
          ? route.fulfill({ json: integrationPreviewFixture() })
          : route.fulfill({
              status: 409,
              json: {
                error:
                  preview === 'unmatched'
                    ? { code: 'INVALID_CONFIGURATION', message: UNMATCHED }
                    : {
                        code: 'NOT_SUPPORTED',
                        message: 'QuickBooks Online cannot preview a sync yet',
                      },
              },
            });
      }
      if (path.endsWith('/sync'))
        return route.fulfill({ json: integrationManageFixture().recentRuns[0] });
      return route.fulfill({ json: detail });
    },
  );
  return { writes, previews: () => previews };
}

test('R10: the first sync’s review previews the counts per object; only Start begins the sync', async ({
  page,
}) => {
  const sent = await serve(page, 'counts');
  await page.goto(base);
  const run = page.getByRole('button', { name: 'Run First Sync' }).first();
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  const dialog = page.getByRole('dialog', { name: 'Run First Sync' });
  const preview = dialog.getByTestId('first-sync-preview');
  const table = preview.getByRole('table', { name: 'What the first sync would do, per object' });
  await expect(table).toBeVisible();
  for (const heading of ['Object', 'Add', 'Update', 'Skip', 'Possible duplicates'])
    await expect(table.getByRole('columnheader', { name: heading, exact: true })).toBeVisible();
  const invoices = table.getByRole('row', { name: /^Invoices/ });
  await expect(invoices.getByRole('cell')).toHaveText(['12', '3', '1', '2']);
  const customers = table.getByRole('row', { name: /^Customers/ });
  await expect(customers.getByRole('cell')).toHaveText(['5', '0', '4', '0']);
  await expect(table.getByRole('row', { name: /^Total/ }).getByRole('cell')).toHaveText([
    '17',
    '3',
    '5',
    '2',
  ]);
  await expect(preview).toContainText(
    'The preview only reads: it writes no records, starts no sync or job and sends no notifications.',
  );
  // Looking at the preview sent nothing but reads; Cancel starts nothing.
  expect(sent.writes).toEqual([]);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(sent.writes).toEqual([]);

  // Opening the review again counts again; Start First Sync is what starts it.
  await run.click();
  await expect(table).toBeVisible();
  expect(sent.previews()).toBe(2);
  await dialog.getByTestId('first-sync-start').click();
  await expect
    .poll(() => sent.writes)
    .toEqual([`/api/v1/business/integrations/connections/${MANAGE_INTEGRATION_ID}/sync`]);
});

test('R10: a provider whose connector cannot preview says so, and the first sync still waits for Start', async ({
  page,
}) => {
  const sent = await serve(page, 'unsupported');
  await page.goto(base);
  const run = page.getByRole('button', { name: 'Run First Sync' }).first();
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  const dialog = page.getByRole('dialog', { name: 'Run First Sync' });
  const preview = dialog.getByTestId('first-sync-preview');
  await expect(preview).toContainText(
    "QuickBooks Online can't preview a sync yet, so no counts are shown.",
  );
  await expect(preview.getByRole('table')).toHaveCount(0);
  // Asking again would not change the answer, so there is no Try again.
  await expect(preview.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  expect(sent.writes).toEqual([]);
  await dialog.getByTestId('first-sync-start').click();
  await expect.poll(() => sent.writes).toHaveLength(1);
});

test('R10: a company no payroll client is matched to says what to do, not that settings conflict', async ({
  page,
}) => {
  await serve(page, 'unmatched');
  await page.goto(base);
  const run = page.getByRole('button', { name: 'Run First Sync' }).first();
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  await expect(page.getByTestId('first-sync-preview').getByRole('status')).toHaveText(UNMATCHED);
});

test('R10: at 390 px the preview fits the screen; only its table scrolls sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serve(page, 'counts');
  await page.goto(base);
  const run = page.getByRole('button', { name: 'Run First Sync' }).first();
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  const dialog = page.getByRole('dialog', { name: 'Run First Sync' });
  const preview = dialog.getByTestId('first-sync-preview');
  const table = preview.getByRole('table', { name: 'What the first sync would do, per object' });
  await expect(table).toBeVisible();
  for (const box of [await dialog.boundingBox(), await preview.boundingBox()])
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // The last column is reached by scrolling the table, and Start below it by scrolling the review.
  const last = table.getByRole('columnheader', { name: 'Possible duplicates' });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  const start = dialog.getByTestId('first-sync-start');
  await start.scrollIntoViewIfNeeded();
  await expect(start).toBeInViewport();
});

test('R10: a connection made anew opens the review again, though it synced before', async ({
  page,
}) => {
  const before = '2026-01-05T09:00:00.000Z';
  const fresh = neverSynced();
  const sent = await serve(page, 'counts', {
    ...fresh,
    connectedAt: '2026-02-01T09:00:00.000Z',
    lastSyncAt: before,
    health: { ...fresh.health, lastSuccessAt: before },
  });
  await page.goto(base);
  const run = page.getByRole('button', { name: 'Run First Sync' }).first();
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  await expect(page.getByRole('dialog', { name: 'Run First Sync' })).toBeVisible();
  expect(sent.writes).toEqual([]);
});

test('R10: a first sync that left some records out has run: the button says Sync Now', async ({
  page,
}) => {
  const fresh = neverSynced();
  const run = integrationManageFixture().recentRuns[0];
  await serve(page, 'counts', {
    ...fresh,
    connectedAt: '2026-02-01T09:00:00.000Z',
    recentRuns: [
      { ...run, status: 'PARTIAL', failedCount: 1, createdAt: '2026-02-01T09:05:00.000Z' },
    ],
  });
  await page.goto(base);
  await expect(page.getByRole('button', { name: 'Sync Now' }).first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole('button', { name: 'Run First Sync' })).toHaveCount(0);
});
