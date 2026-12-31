import { expect, test } from '@playwright/test';

// Clients Review 3 R16: a client's Activity lists each change to one of its services with the
// service's name, and the entry opens the client's Services. Views, exports and tax ID reveals
// stay in the audit log only. Mock mode as the Owner; Jamie Sample is mock client 1, synthetic
// data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const JAMIE = '0199b6a1-0000-7000-8000-000000000001';
const shots = 'e2e/screenshots/nahid-clients-r16';

test.describe.configure({ timeout: 180_000 });

test('R16: a service added is on the client’s Activity and opens their Services', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app(`/clients/${JAMIE}/activity`));
  const activity = page.getByTestId('client-activity');
  await expect(activity).toContainText('Client added', { timeout: 60_000 });
  const service = activity.getByTestId('activity-entry').filter({ hasText: 'Service added' });
  await expect(service.first()).toBeVisible();
  const open = service.first().getByRole('link', { name: 'Open' });
  // The link carries where it came from (?from=), so Back returns to the Activity.
  await expect(open).toHaveAttribute('href', new RegExp(`^/clients/${JAMIE}/services(\\?|$)`));
  // Audit-only actions are never Activity.
  await expect(activity).not.toContainText(/viewed|exported|revealed/i);
  await page.screenshot({ path: `${shots}/activity-service-added.png`, fullPage: true });

  await open.click();
  await expect(page).toHaveURL(new RegExp(`/clients/${JAMIE}/services(\\?|$)`), {
    timeout: 60_000,
  });
  await expect(page.getByRole('heading', { name: 'Services', exact: true }).first()).toBeVisible({
    timeout: 60_000,
  });
  await page.screenshot({ path: `${shots}/opens-services.png` });
});
