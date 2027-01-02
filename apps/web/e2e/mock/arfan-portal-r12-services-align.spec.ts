// Client Portal Review 3 R12: My Services says the same as the other pages. An invoice in
// Upcoming Payments has the status the Invoices page gives it (Due Soon, never a separate "Due
// Now"), and an appointment in Recent Activity is at the time the Appointments page shows: in the
// time zone the client chose there, named. Mock mode, as the mock client. Synthetic data.
import { expect, type Page, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const INVOICE_LABELS = [
  'Pending',
  'Due Soon',
  'Paid',
  'Upcoming',
  'Canceled',
  'Overdue',
  'Processing',
];

/** One of My Services' lower panels, by its heading. */
const panel = (page: Page, title: string) =>
  page
    .getByRole('heading', { name: title, exact: true })
    .locator('xpath=ancestor::*[contains(@class,"border-folder-border")][1]');

test('Upcoming Payments shows each invoice with the Invoices page’s status', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/services'));
  const payments = panel(page, 'Upcoming Payments');
  await expect(payments).toBeVisible({ timeout: 60_000 });
  const rows = payments.getByRole('listitem');
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  // The status chip is the row's first text; it is always one the Invoices page uses.
  for (const row of await rows.all()) {
    const label = (await row.innerText()).split('\n')[0]!.trim();
    expect(INVOICE_LABELS).toContain(label);
    expect(label).not.toBe('Due Now');
  }
  // And the same invoice says the same on the Invoices page.
  const first = rows.first();
  const label = (await first.innerText()).split('\n')[0]!.trim();
  const title = (await first.innerText()).split('\n')[1]!.trim();
  await page.goto(portal('/lvp/invoices'));
  const invoiceRow = page.getByRole('row').filter({ hasText: title }).first();
  await expect(invoiceRow).toBeVisible({ timeout: 60_000 });
  await expect(invoiceRow).toContainText(label);
});

test('an appointment in Recent Activity names the firm zone and the zone the client chose', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  // The zone the client picked on the Appointments page (kept on this device).
  await page.addInitScript(() => localStorage.setItem('firmivra_portal_tz_lvp', 'America/Denver'));
  await page.goto(portal('/lvp/services'));
  const activity = panel(page, 'Recent Activity');
  await expect(activity).toBeVisible({ timeout: 60_000 });
  const toggle = activity.getByRole('button', { expanded: false });
  if (await toggle.count()) await toggle.first().click();
  const appointments = activity
    .getByRole('listitem')
    .filter({ hasText: /Appointment (completed|missed|cancelled|scheduled)/ });
  const n = await appointments.count();
  expect(n).toBeGreaterThan(0);
  for (const row of await appointments.all()) {
    // The lead's Dec 13 review (#1890): when the zones differ, both, as the Appointments page.
    await expect(row.locator('time')).toContainText(
      /\d{1,2}(:\d{2})? [AP]M Eastern firm \/ \d{1,2}(:\d{2})? [AP]M Mountain client$/,
    );
  }
  // Anything else stays a plain time, with no zone name.
  const other = activity
    .getByRole('listitem')
    .filter({ hasNotText: /Appointment (completed|missed|cancelled|scheduled)/ });
  for (const row of await other.all()) {
    await expect(row.locator('time')).not.toContainText('Mountain');
  }
});

test('My Services has no sideways scroll at phone width', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal('/lvp/services'));
  await expect(panel(page, 'Upcoming Payments')).toBeVisible({ timeout: 60_000 });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});

test.describe('from a device in another time zone', () => {
  test.use({ timezoneId: 'Asia/Dhaka' });

  for (const [name, width] of [
    ['desktop', 1440],
    ['phone', 390],
  ] as const) {
    test(`a time that names both zones stays beside the title (${name})`, async ({ page }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(portal('/lvp/services'));
      const activity = panel(page, 'Recent Activity');
      await expect(activity).toBeVisible({ timeout: 60_000 });
      const toggle = activity.getByRole('button', { expanded: false });
      if (await toggle.count()) await toggle.first().click();
      const rows = activity.getByRole('listitem').filter({ hasText: /Eastern firm \// });
      expect(await rows.count()).toBeGreaterThan(0);
      for (const row of await rows.all()) {
        // Where the words really are, not the boxes around them.
        const overlap = await row.evaluate((li) => {
          const rects = (node: Element) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            return [...range.getClientRects()];
          };
          const time = li.querySelector('time')!;
          const words = [...li.querySelectorAll('span')].filter(
            (s) => !s.contains(time) && !time.contains(s) && !!s.textContent?.trim(),
          );
          return rects(time).some((t) =>
            words
              .flatMap(rects)
              .some(
                (w) =>
                  t.left < w.right - 1 &&
                  w.left < t.right - 1 &&
                  t.top < w.bottom - 1 &&
                  w.top < t.bottom - 1,
              ),
          );
        });
        expect(overlap).toBe(false);
      }
      await activity.screenshot({
        path: `e2e/screenshots/arfan-portal-services-time/${name}.png`,
      });
    });
  }
});
