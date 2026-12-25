import { expect, test } from '@playwright/test';
import { record, routeClientRecord } from './r23-fixtures';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const JAMIE = '0199b6a1-0000-7000-8000-000000000001';

test('the dashboard: counters, recent documents and their filters', async ({ page }) => {
  // The mock requests are dated early October 2026 (expiry and the 30-day window follow them).
  await page.clock.setFixedTime(new Date('2026-10-08T18:00:00Z'));
  await page.goto(app('/firm-sign'));
  await expect(page.getByTestId('page-title')).toHaveText('Firm Sign');
  // The mock's counters are the mockup's.
  for (const [key, count] of [
    ['DRAFT', 12],
    ['NEEDS_APPROVAL', 3],
    ['SENT', 18],
    ['COMPLETED', 42],
    ['VOIDED', 0],
  ] as const) {
    await expect(page.getByTestId(`counter-${key}`)).toContainText(String(count));
  }
  const table = page.getByRole('table', { name: 'Recent documents' });
  await expect(table.getByRole('row')).toHaveCount(6);
  await expect(
    table.getByRole('link', { name: 'Payroll Authorization', exact: true }),
  ).toBeVisible();
  await page.getByLabel('Search documents').fill('Bookkeeping');
  await expect(
    table.getByRole('link', { name: 'Bookkeeping Services Agreement', exact: true }),
  ).toBeVisible();
  await expect(table.getByRole('link', { name: 'Payroll Authorization', exact: true })).toHaveCount(
    0,
  );
  // Every way to start links to its screen.
  const start = page.getByRole('group', { name: 'Start a request' });
  await expect(start.getByRole('link', { name: /Use Template/ })).toHaveAttribute(
    'href',
    '/firm-sign/templates',
  );
  await expect(start.getByRole('link', { name: /New Signature Request/ })).toHaveAttribute(
    'href',
    '/firm-sign/new',
  );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBeTruthy();
});

test('the dashboard fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(app('/firm-sign'));
  await expect(page.getByTestId('counter-DRAFT')).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBeTruthy();
});

test('a counter opens All requests with its status', async ({ page }) => {
  await page.goto(app('/firm-sign'));
  await page.getByTestId('counter-COMPLETED').click();
  await expect(page).toHaveURL(/\/firm-sign\/requests\?status=COMPLETED$/);
  await expect(page.getByLabel('Status')).toHaveValue('COMPLETED');
});

test("FS-R34: All requests keeps its saved date range after a request's detail page, and a counter's status still wins", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-10-08T18:00:00Z'));
  await page.goto(app('/firm-sign/requests'));
  const range = page.getByLabel('Last activity');
  const status = page.getByLabel('Status');
  // All requests starts at All Time; the user narrows it and picks a status.
  await expect(range).toHaveValue('all');
  await range.selectOption('7');
  await status.selectOption('VIEWED');
  const table = page.getByRole('table', { name: 'Signature requests' });
  // Earlier specs in the same mock run can add more requests with this title: any of them will do.
  await table
    .getByRole('link', { name: 'Bookkeeping Services Agreement', exact: true })
    .first()
    .click();
  await expect(page.getByTestId('page-title')).toHaveText('Bookkeeping Services Agreement');
  // Back from the detail page: the saved range (and status) are kept, not reset to All Time.
  await page.goBack();
  await expect(page).toHaveURL(/\/firm-sign\/requests$/);
  await expect(range).toHaveValue('7');
  await expect(status).toHaveValue('VIEWED');
  // A dashboard counter's ?status= wins over the saved status; the saved range stays.
  await page.goto(app('/firm-sign'));
  await page.getByTestId('counter-COMPLETED').click();
  await expect(page).toHaveURL(/\/firm-sign\/requests\?status=COMPLETED$/);
  await expect(status).toHaveValue('COMPLETED');
  await expect(range).toHaveValue('7');
});

test('FS-003: Send from Client Record shortcut is keyboard-accessible and routes to client selection', async ({
  page,
}) => {
  await page.goto(app('/firm-sign'));
  const start = page.getByRole('group', { name: 'Start a request' });
  const clientRecordLink = start.getByRole('link', { name: /Send from Client Record/ });
  await expect(clientRecordLink).toBeVisible();
  await expect(clientRecordLink).toHaveAttribute('href', '/clients');
  await clientRecordLink.click();
  await expect(page).toHaveURL(/\/clients$/);
});

test('FS-001: Delivered status is filterable and visible on full list and client tab', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-10-08T18:00:00Z'));

  // 1. All requests: status filter offers Delivered
  await page.goto(app('/firm-sign/requests'));
  const statusSelect = page.getByLabel('Status');
  await expect(statusSelect.locator('option[value="DELIVERED"]')).toHaveText('Delivered');

  // Filter explicitly by DELIVERED -> shows Delivered requests with Delivered badge
  await statusSelect.selectOption('DELIVERED');
  await expect(statusSelect).toHaveValue('DELIVERED');
  const table = page.getByRole('table', { name: 'Signature requests' });
  await expect(table.getByRole('row').first()).toBeVisible();
  await expect(table.getByText('Delivered').first()).toBeVisible();

  // 2. Sent filter includes SENT and DELIVERED (folding)
  await statusSelect.selectOption('SENT');
  await expect(statusSelect).toHaveValue('SENT');
  await expect(table.getByText('Sent').first()).toBeVisible();

  // 3. Client Signatures tab offers Delivered filter option
  await routeClientRecord(page, record(1, { id: JAMIE, displayName: 'Jamie Sample' }));
  await page.goto(app(`/clients/${JAMIE}/signatures`));
  // Exact: the client header's Set status menu (Clients Review 3 R17) also names a status.
  const clientStatusSelect = page.getByLabel('Status', { exact: true });
  await expect(clientStatusSelect).toBeVisible();
  await expect(clientStatusSelect.locator('option[value="DELIVERED"]')).toHaveText('Delivered');
});

test('FS-005: Dashboard recent documents show sender, next action, and expiry', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-10-08T18:00:00Z'));
  await page.goto(app('/firm-sign'));

  const table = page.getByRole('table', { name: 'Recent documents' });
  await expect(table.locator('th', { hasText: 'Sender' })).toBeVisible();
  await expect(table.locator('th', { hasText: 'Waiting On' })).toBeVisible();
  await expect(table.locator('th', { hasText: 'Expires' })).toBeVisible();

  // Verify rows contain sender and waiting on details
  const firstRow = table.getByRole('row').nth(1);
  await expect(firstRow).toBeVisible();
  await expect(firstRow).toContainText('Mock User');
});

test('FS-002: Created and Edited audit events persist with actor, timestamp, and version across reload', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-10-08T18:00:00Z'));

  // 1. Create a fresh draft
  await page.goto(app('/firm-sign/new'));
  await page.getByLabel('Document name').fill('Draft Audit Test');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(/\/firm-sign\/requests\/[0-9a-f-]+\/prepare$/);

  const requestId = page.url().match(/requests\/([0-9a-f-]+)\/prepare/)?.[1];
  expect(requestId).toBeTruthy();

  // 2. Perform two edits in the prepare settings step (internal note)
  await page.goto(app(`/firm-sign/requests/${requestId}/prepare?step=settings`));
  await page.getByLabel('Only your team sees this note').fill('First edit note');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('button', { name: 'Save settings' })).toBeDisabled();

  // Edit 2: update note again
  await page.getByLabel('Only your team sees this note').fill('Second edit note');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('button', { name: 'Save settings' })).toBeDisabled();

  // 3. View request detail timeline
  await page.goto(app(`/firm-sign/requests/${requestId}`));
  const timeline = page.getByTestId('timeline');
  await expect(timeline).toBeVisible();
  await expect(timeline).toContainText('Created (v1)');
  await expect(timeline).toContainText('Edited (v2)');
  await expect(timeline).toContainText('Edited (v3)');
  await expect(timeline).toContainText('Mock User');

  // 4. Reload page and verify all audit records persist
  await page.reload();
  await expect(timeline).toBeVisible();
  await expect(timeline.locator('li')).toHaveCount(3);
  await expect(timeline).toContainText('Created (v1)');
  await expect(timeline).toContainText('Edited (v2)');
  await expect(timeline).toContainText('Edited (v3)');
  await expect(timeline).toContainText('Mock User');
});

test('FS-C06, FS-D01, FS-D02, FS-D03: Dashboard in-person shortcut, creation route explanations, and unclipped date filter', async ({
  page,
}) => {
  await page.goto(app('/firm-sign'));

  // FS-D02: creation routes have distinct labels and explanations
  const startGroup = page.getByRole('group', { name: 'Start a request' });
  await expect(startGroup.getByText('Start fresh with custom files and recipients')).toBeVisible();
  await expect(
    startGroup.getByText('Upload PDF or Word files to send for signature'),
  ).toBeVisible();
  await expect(
    startGroup.getByText('Send a document from your saved firm templates'),
  ).toBeVisible();

  // FS-C06 / FS-D01: In-Person Signing shortcut is active and interactive
  const quickActions = page.getByTestId('firm-sign-quick-actions');
  const inPersonLink = quickActions.getByRole('link', { name: 'In-Person Signing' });
  await expect(inPersonLink).toBeVisible();
  await expect(inPersonLink).toHaveAttribute('href', '/firm-sign/requests');

  // FS-D03: Last 30 Days label in date filter is fully legible
  const dateFilter = page.getByLabel('Last activity');
  await expect(dateFilter).toBeVisible();
  await expect(dateFilter).toHaveValue('30');
  await expect(dateFilter.locator('option[value="30"]')).toHaveText('Last 30 Days');
});
