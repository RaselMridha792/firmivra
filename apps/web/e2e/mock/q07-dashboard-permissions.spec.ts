import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test('Q07: a custom grant removes dashboard actions during loading and after resolution', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.sessionStorage.setItem('fv-mock-role', 'STAFF');
    // This member's custom grants remove appointment edits but retain client view.
    window.sessionStorage.setItem('fv-mock-no-edit', 'APPOINTMENTS');
    window.sessionStorage.setItem('fv-mock-fail', 'dashboard.permissions@slow');
  });

  await page.goto(app('/'));
  const row = page.getByTestId('upcoming-row').first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  await row.getByRole('button', { name: /Actions for/ }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: 'View Details' })).toBeVisible();
  for (const action of ['Edit', 'Reschedule', 'Send Reminder', 'Mark Complete', 'Cancel'])
    await expect(menu.getByRole('menuitem', { name: action, exact: true })).toHaveCount(0);

  // The member still has Clients: VIEW, while the server-resolved custom grant denies EDIT.
  await expect(menu.getByRole('menuitem', { name: 'Open Client' })).toBeVisible({
    timeout: 10_000,
  });
  for (const action of ['Edit', 'Reschedule', 'Send Reminder', 'Mark Complete', 'Cancel'])
    await expect(menu.getByRole('menuitem', { name: action, exact: true })).toHaveCount(0);
  await menu.screenshot({ path: 'test-results/q07-dashboard-permissions.png' });
});

test('without the Dashboard, its page says so and the rest of the workspace stays open', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.sessionStorage.setItem('fv-mock-role', 'STAFF');
    window.sessionStorage.setItem('fv-mock-no-view', 'DASHBOARD');
  });
  await page.goto(app('/'));
  await expect(page.getByTestId('page-forbidden')).toContainText(
    "You don't have permission to see this.",
    { timeout: 60_000 },
  );
  // One message: no numbers, no widgets and nothing to try again.
  await expect(page.getByTestId('page-title')).toHaveText('Dashboard');
  await expect(page.getByTestId('kpi-card')).toHaveCount(0);
  await expect(page.getByTestId('dashboard-widget')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);

  // The menu and the New button work as before.
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'New task' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Tasks', exact: true }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(page.getByTestId('page-title')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('page-forbidden')).toHaveCount(0);
});
