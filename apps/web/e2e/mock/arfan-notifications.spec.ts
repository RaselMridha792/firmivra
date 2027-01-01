import { expect, test } from '@playwright/test';

const port = Number(process.env['WEB_PORT'] ?? '3000') + 1;

test('Super Admin Notifications renders the API states and responsive layouts', async ({
  page,
}) => {
  // The Notifications screen is mock-first and has no platform API contract yet.
  // The mock notifications are dated Oct 1-14, 2026; the screen opens on the last 30 days.
  await page.clock.setFixedTime(new Date('2026-10-15T12:00:00Z'));
  await page.route('**/api/v1/**', (route) => route.abort());
  await page.setViewportSize({ width: 1440, height: 1024 });
  await page.goto(`http://admin.localhost:${port}/notifications`);
  await page.addStyleTag({
    content: '[data-testid="mock-badge"], nextjs-portal { display: none !important; }',
  });

  await expect(page.getByTestId('page-title')).toHaveText('Notifications');
  const modules = (process.env['PLAYWRIGHT_API_MOCK'] ?? 'all')
    .split(',')
    .map((item) => item.trim());
  const notificationsMocked = modules.includes('all') || modules.includes('adminNotifications');
  const emptyModules = (process.env['PLAYWRIGHT_API_MOCK_EMPTY'] ?? '')
    .split(',')
    .map((item) => item.trim());
  const notificationsEmpty =
    emptyModules.includes('all') || emptyModules.includes('adminNotifications');

  if (!notificationsMocked) {
    await expect(
      page
        .getByRole('heading', { name: 'Notifications are unavailable' })
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Try Again' }).filter({ visible: true }).first(),
    ).toBeVisible();
    await page.screenshot({
      path: 'e2e/screenshots/arfan-notifications/api-unavailable.png',
      fullPage: true,
    });
    return;
  }

  if (notificationsEmpty) {
    await expect(
      page.getByRole('heading', { name: 'No notifications yet' }).filter({ visible: true }).first(),
    ).toBeVisible();
    await expect(
      page
        .getByText(/Showing 0.*0 of 0 notifications/)
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    await page.screenshot({
      path: 'e2e/screenshots/arfan-notifications/empty.png',
      fullPage: true,
    });
    return;
  }

  await expect(page.getByText('124', { exact: true })).toBeVisible();
  await expect(page.getByText('Payment Failed', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Showing 1–7 of 124 notifications')).toBeVisible();

  for (const width of [1536, 1440, 768, 375]) {
    await page.setViewportSize({ width, height: 1024 });
    const firstRow =
      width >= 1280
        ? page.locator('table tbody tr').filter({ hasText: 'Payment Failed' })
        : page.locator('article').filter({ hasText: 'Payment Failed' });
    await expect(firstRow).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    const filename =
      width === 1536
        ? 'reference-width.png'
        : width === 1440
          ? 'desktop.png'
          : width === 768
            ? 'tablet.png'
            : 'mobile.png';
    await page.screenshot({
      path: `e2e/screenshots/arfan-notifications/${filename}`,
      fullPage: true,
    });
  }

  await page
    .getByRole('searchbox', { name: 'Search notifications, firms, users' })
    .fill('nothing matches this search');
  await expect(
    page.getByText('No notifications match your filters').filter({ visible: true }).first(),
  ).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search notifications, firms, users' }).clear();

  await page.getByRole('tab', { name: 'Billing & Subscriptions' }).click();
  await page.getByLabel('Notification priority').selectOption('CRITICAL');
  await expect(page.locator('article').filter({ hasText: 'Payment Failed' })).toBeVisible();
  await expect(page.locator('article').filter({ hasText: 'Subscription Renewed' })).toBeHidden();

  await page.getByLabel('Date range').selectOption('CUSTOM');
  await page.getByLabel('From date').fill('2026-10-10');
  await page.getByLabel('To date').fill('2026-10-01');
  await expect(
    page.getByText('The end date must be on or after the start date.', { exact: true }),
  ).toBeVisible();
});

test('Super Admin sidebar collapse stays after a reload', async ({ page }) => {
  await page.goto(`http://admin.localhost:${port}/notifications`);
  const menu = page.getByRole('navigation', { name: 'Main' });
  await page.getByRole('button', { name: 'Collapse menu' }).click();
  await expect(menu).toHaveAttribute('data-collapsed', 'true');

  await page.reload();
  await expect(menu).toHaveAttribute('data-collapsed', 'true');

  // Collapsed, the person and Logout are icons that stay inside the slim menu.
  const logout = menu.getByRole('button', { name: 'Logout' });
  await expect(logout).toBeVisible();
  const [menuBox, logoutBox] = await Promise.all([menu.boundingBox(), logout.boundingBox()]);
  expect(logoutBox!.x + logoutBox!.width).toBeLessThanOrEqual(menuBox!.x + menuBox!.width);
  // Focus, not hover: in dev, Next's indicator sits over the menu's bottom corner.
  await logout.focus();
  await expect(page.getByTestId('nav-tip')).toHaveText('Logout');

  await page.getByRole('button', { name: 'Expand menu' }).click();
  await expect(menu).not.toHaveAttribute('data-collapsed', 'true');
});

test('Super Admin header bell shows recent items and View all', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-15T12:00:00Z'));
  await page.route('**/api/v1/**', (route) => route.abort());
  await page.goto(`http://admin.localhost:${port}/notifications`);
  await page.locator('summary[aria-label="Notifications, 37 unread"]').click();
  const recent = page.getByRole('region', { name: 'Recent notifications' });
  await expect(recent).toContainText('Security Event');
  await expect(recent.getByText('high', { exact: true })).toBeVisible();
  await expect(recent.getByRole('link', { name: 'View all' })).toHaveAttribute(
    'href',
    '/notifications',
  );
});

test('notification filters survive reload and All resets only status', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-15T12:00:00Z'));
  await page.route('**/api/v1/**', (route) => route.abort());
  await page.goto(`http://admin.localhost:${port}/notifications`);

  await page.getByRole('tab', { name: 'Billing & Subscriptions' }).click();
  await page.getByLabel('Notification status').selectOption('UNREAD');
  await page.getByLabel('Notification priority').selectOption('CRITICAL');
  await page.getByRole('searchbox', { name: 'Search notifications, firms, users' }).fill('Payment');
  await expect(page).toHaveURL(/category=BILLING_SUBSCRIPTIONS/);
  await expect(page).toHaveURL(/status=UNREAD/);
  await expect(page).toHaveURL(/priority=CRITICAL/);
  await expect(page).toHaveURL(/q=Payment/);

  await page.reload();
  await expect(page.getByRole('tab', { name: 'Billing & Subscriptions' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByLabel('Notification status')).toHaveValue('UNREAD');
  await expect(page.getByLabel('Notification priority')).toHaveValue('CRITICAL');
  await expect(
    page.getByRole('searchbox', { name: 'Search notifications, firms, users' }),
  ).toHaveValue('Payment');

  await page.getByRole('button', { name: /All Notifications/ }).click();
  await expect(page).not.toHaveURL(/status=/);
  await expect(page).toHaveURL(/priority=CRITICAL/);
});

test('opening an unread notification marks it read and keeps its filters', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-15T12:00:00Z'));
  await page.route('**/api/v1/**', (route) => route.abort());
  await page.goto(`http://admin.localhost:${port}/notifications?category=BILLING_SUBSCRIPTIONS`);
  const row = page.locator('tr').filter({ hasText: 'Payment Failed' }).first();
  await expect(row.locator('td').nth(6)).toContainText('Unread');
  await row.getByRole('button', { name: 'Payment Failed', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Payment Failed' })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(row.locator('td').nth(6)).toContainText('Read');
  await expect(page).toHaveURL(/category=BILLING_SUBSCRIPTIONS/);
});
