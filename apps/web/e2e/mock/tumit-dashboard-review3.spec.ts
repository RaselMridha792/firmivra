import { expect, type Locator, type Page, test } from '@playwright/test';

// Dashboard Review 3 (firmivra-team#78), mock mode: R01 Service Breakdown slices, R02 the bell,
// R03 an open Dashboard after a task change in another tab, R04 the first card keeps the
// defaults, R05 Recent Messages opens the exact thread. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
test.use({ viewport: { width: 1440, height: 1000 } });

/** Moves the pointer onto the middle of a slice's arc (a ring's own middle is its hole). */
async function pointAtSlice(page: Page, slice: Locator) {
  const at = await slice.evaluate((el) => {
    const path = el as SVGPathElement;
    const p = path.getPointAtLength(path.getTotalLength() / 2);
    const m = path.getScreenCTM()!;
    return { x: p.x * m.a + p.y * m.c + m.e, y: p.x * m.b + p.y * m.d + m.f };
  });
  await page.mouse.move(at.x, at.y);
  return at;
}

test('R01: a slice shows its service, amount and share, and Other opens its payments', async ({
  page,
}) => {
  await page.goto(app('/'));
  const widget = page.getByRole('region', { name: 'Service Breakdown' });
  const tip = widget.getByTestId('service-tooltip');
  const first = widget.getByTestId('service-slice').first();
  await expect(first).toBeVisible({ timeout: 60_000 });
  await pointAtSlice(page, first);
  await expect(tip).toHaveText(/^Personal Tax Prep: \$[\d,]+(\.\d{2})? \(42%\)$/);
  await expect(widget.getByTestId('service-center')).toContainText('Personal Tax Prep');

  // The legend stays the labeled keyboard way in, with the same tooltip.
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);
  const otherLine = widget.getByRole('link', { name: /^Other: / });
  await otherLine.focus();
  await expect(tip).toHaveText(/^Other: \$[\d,]+(\.\d{2})? \(5%\)$/);
  await otherLine.blur();

  const other = widget.locator('[data-testid="service-slice"][data-service="NONE"]');
  const at = await pointAtSlice(page, other);
  await expect(tip).toContainText('Other:');
  await page.mouse.click(at.x, at.y);
  await expect(page).toHaveURL(
    /\/invoices\/payments\?start=[\d-]+&end=[\d-]+&service=NONE&back=dashboard$/,
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('service-filter')).toBeVisible({ timeout: 60_000 });
  // One way back, not two: the card's own Back to Dashboard, no origin bar besides.
  await expect(page.getByTestId('back-to-dashboard')).toHaveCount(1);
  await expect(page.getByTestId('back-to-origin')).toHaveCount(0);
  await page.getByTestId('back-to-dashboard').click();
  await expect(page.getByTestId('firm-dashboard')).toBeVisible({ timeout: 60_000 });
});

test('R02: opening the bell marks nothing; opening one notice marks only that one read', async ({
  page,
}) => {
  await page.goto(app('/'));
  const bell = page.getByRole('button', { name: /^Notifications/ });
  await expect(bell).toHaveAccessibleName('Notifications, 3 unread', { timeout: 60_000 });
  await bell.click();
  const list = page.getByTestId('bell-list');
  await expect(list.getByTestId('bell-item').first()).toBeVisible({ timeout: 30_000 });
  // Opening the list leaves every notice unread.
  await page.waitForTimeout(2_000);
  await page.keyboard.press('Escape');
  await expect(bell).toHaveAccessibleName('Notifications, 3 unread');

  await bell.click();
  await list.getByTestId('bell-item').filter({ hasText: 'Document request answered' }).click();
  await expect(page).not.toHaveURL(app('/'), { timeout: 60_000 });
  await page.goBack();
  await expect(bell).toHaveAccessibleName('Notifications, 2 unread', { timeout: 30_000 });
  await bell.click();
  // The other two stay unread (bold) and the history stays.
  for (const title of ['New message from Jamie Sample', 'Document not available'])
    await expect(list.getByText(title, { exact: true })).toHaveClass(/font-semibold/);
  await expect(list.getByText('Document request answered', { exact: true })).not.toHaveClass(
    /font-semibold/,
  );
  await page.getByRole('button', { name: 'Mark All Read' }).click();
  await expect(bell).toHaveAccessibleName('Notifications', { timeout: 30_000 });
});

test('R03: a task changed on the Tasks page in another tab refetches the open Dashboard', async ({
  context,
}) => {
  const dashboard = await context.newPage();
  await dashboard.goto(app('/'));
  const numbers = dashboard.getByRole('region', { name: 'Tasks Due' });
  await expect(numbers.getByRole('listitem').first()).toBeVisible({ timeout: 60_000 });
  // From now on the dashboard's summary answers slowly, so its refetch can be seen.
  await dashboard.evaluate(() =>
    window.sessionStorage.setItem('fv-mock-fail', 'dashboard.summary@slow'),
  );
  const keyNumbers = dashboard.getByRole('region', { name: 'Key numbers' });
  await expect(keyNumbers).not.toHaveAttribute('aria-busy', 'true');

  const tasks = await context.newPage();
  await tasks.goto(app('/tasks'));
  const actions = tasks.getByRole('button', { name: /^Actions for / }).first();
  await expect(actions).toBeVisible({ timeout: 60_000 });
  await actions.click();
  await tasks.getByRole('menuitem', { name: 'Mark as In Progress' }).click();
  await expect(tasks.getByText('Marked in progress.')).toBeVisible({ timeout: 30_000 });

  // The open Dashboard refetches without a reload, and keeps its list while it does.
  await expect(keyNumbers).toHaveAttribute('aria-busy', 'true', { timeout: 5_000 });
  await expect(numbers.getByRole('listitem').first()).toBeVisible();
  await expect(keyNumbers).not.toHaveAttribute('aria-busy', 'true', { timeout: 30_000 });
});

test('R04: the first card added keeps the two default cards before it', async ({ page }) => {
  await page.goto(app('/settings/dashboard-cards'));
  await expect(page.getByTestId('using-defaults')).toContainText('Adding a card keeps them', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Add Card' }).click();
  const dialog = page.getByTestId('card-dialog');
  await dialog.getByLabel('Service').selectOption({ label: 'Bookkeeping' });
  await dialog.getByLabel('What it counts').selectOption({ label: 'In a status now' });
  await dialog.getByLabel('Status').selectOption({ label: 'Active' });
  await dialog.getByLabel('Label').fill('Active Bookkeeping');
  await page.getByRole('dialog').getByRole('button', { name: 'Add Card' }).click();
  const rows = page.getByTestId('card-row');
  await expect(rows).toHaveCount(3, { timeout: 30_000 });
  await expect(rows.nth(0)).toContainText('Returns In Progress');
  await expect(rows.nth(1)).toContainText('Accepted Returns');
  await expect(rows.nth(2)).toContainText('Active Bookkeeping');
});

test('R04 (DB): Remove asks first and closes the gap; Restore Defaults asks first and brings the defaults back', async ({
  page,
}) => {
  await page.goto(app('/settings/dashboard-cards'));
  await page.getByRole('button', { name: 'Start from the defaults' }).click({ timeout: 60_000 });
  const rows = page.getByTestId('card-row');
  await expect(rows).toHaveCount(2, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Add Card' }).click();
  const dialog = page.getByTestId('card-dialog');
  await dialog.getByLabel('Service').selectOption({ label: 'Bookkeeping' });
  await dialog.getByLabel('What it counts').selectOption({ label: 'In a status now' });
  await dialog.getByLabel('Status').selectOption({ label: 'Active' });
  await dialog.getByLabel('Label').fill('Active Bookkeeping');
  await page.getByRole('dialog').getByRole('button', { name: 'Add Card' }).click();
  await expect(rows).toHaveCount(3, { timeout: 30_000 });

  // Remove asks first; Cancel keeps the card.
  await page.getByRole('button', { name: 'Remove Accepted Returns' }).click();
  const confirm = page.getByRole('dialog', { name: 'Remove Accepted Returns?' });
  await expect(confirm.getByTestId('remove-card-confirm')).toContainText(
    'the cards after it move up',
  );
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(rows).toHaveCount(3);

  await page.getByRole('button', { name: 'Remove Accepted Returns' }).click();
  await confirm.getByRole('button', { name: 'Remove Card' }).click();
  await expect(page.getByText('The card is removed.')).toBeVisible();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Returns In Progress');
  // No gap: the card after it took its slot.
  await expect(rows.nth(1)).toContainText('2Active Bookkeeping');

  // Restore Defaults asks first, then the dashboard is back on the two defaults.
  await page.getByRole('button', { name: 'Restore Defaults' }).click();
  const restore = page.getByRole('dialog', { name: 'Restore the default cards?' });
  await expect(restore.getByTestId('restore-defaults-confirm')).toContainText(
    'Your 2 cards are removed',
  );
  await restore.getByRole('button', { name: 'Restore Defaults' }).click();
  await expect(page.getByText('The default cards are back.')).toBeVisible();
  await expect(page.getByTestId('using-defaults')).toContainText('Returns In Progress');
  await expect(rows).toHaveCount(0);
});

test('R05: a message preview opens that exact thread in one click, with Back to Dashboard', async ({
  page,
}) => {
  await page.goto(app('/'));
  const preview = page
    .getByRole('region', { name: 'Recent Messages' })
    .getByRole('listitem')
    .first()
    .getByRole('link');
  await expect(preview).toHaveAttribute(
    'href',
    /^\/clients\/[^/?]+\/messages\?thread=[0-9a-f-]{36}&from=%2F$/,
    { timeout: 60_000 },
  );
  await expect(preview).toHaveAccessibleName(/\. Open the conversation$/);
  await preview.click();
  await expect(page).toHaveURL(/\/clients\/[^/?]+\/messages\?thread=[0-9a-f-]{36}&from=%2F/, {
    timeout: 60_000,
  });
  const thread = page.getByRole('dialog');
  await expect(thread.getByRole('list', { name: 'Conversation' })).toBeVisible({
    timeout: 60_000,
  });
  await thread.getByRole('button', { name: /Close/ }).first().click();
  await page.getByTestId('back-to-origin').click();
  await expect(page.getByTestId('firm-dashboard')).toBeVisible({ timeout: 60_000 });
});

test('the date in the header follows the firm’s day when the page stays open past midnight', async ({
  page,
}) => {
  // 11 PM on Saturday, December 26 in New York, the firm's time zone.
  await page.clock.setFixedTime(new Date('2026-12-27T04:00:00Z'));
  await page.goto(app('/'));
  await expect(page.getByText('Saturday, December 26, 2026')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('kpi-card')).toHaveCount(6, { timeout: 60_000 });

  // The same tab on Monday morning: coming back to it refreshes the numbers and the date.
  await page.clock.setFixedTime(new Date('2026-12-28T14:00:00Z'));
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('Monday, December 28, 2026')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Saturday, December 26, 2026')).toHaveCount(0);
});
