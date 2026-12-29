// Client Portal Review 3 R16: a client books only the kinds of appointment that are open to client
// booking and whose service is active, and sees the service they are for. Home's two appointment
// cards offer the same next step. Mock mode; synthetic data.
import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/mock/arfan-screenshots/client-portal';

test.describe.configure({ timeout: 180_000 });

test('booking offers active services only, each named', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/appointments?book=new'));
  const kinds = page.getByRole('group', { name: 'Kind of appointment' });
  const consult = kinds.getByRole('button', { name: /Tax consultation/ });
  await expect(consult).toContainText('Tax Preparation', { timeout: 60_000 });
  await expect(kinds.getByRole('button', { name: /Bookkeeping review/ })).toBeVisible();
  // Its service is not active; and one that is not open to client booking.
  await expect(kinds.getByRole('button', { name: /Payroll setup call/ })).toHaveCount(0);
  await expect(kinds.getByRole('button', { name: /Internal planning/ })).toHaveCount(0);
  await page.screenshot({ path: `${shots}/r16-booking-services.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(consult).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
});

test('the firm sees why clients cannot book a type whose service is inactive', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/calendar/types'));
  const row = page.getByRole('row', { name: /Payroll setup call/ });
  await expect(row).toContainText('No, service inactive', { timeout: 60_000 });
  await expect(page.getByRole('row', { name: /Tax consultation/ })).toContainText('Yes');
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/r16-type-service-inactive.png` });
});

for (const booking of [true, false]) {
  test(`Home with no appointment: both cards say the same with booking ${booking ? 'on' : 'off'}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.addInitScript((allow) => {
      sessionStorage.setItem('firmivra-mock:my-appointments', 'none');
      sessionStorage.setItem(
        'firmivra-mock:portal-contact',
        JSON.stringify({
          showCorporateOffice: true,
          showLocalOffice: true,
          allowPhone: true,
          allowSms: true,
          allowEmail: true,
          allowSecureMessage: true,
          allowAppointmentLink: allow,
        }),
      );
    }, booking);
    await page.goto(portal('/lvp/home'));
    const label = booking ? 'Schedule Now' : 'View All';
    const other = booking ? 'View All' : 'Schedule Now';
    const href = booking ? '/lvp/appointments?book=new' : '/lvp/appointments';
    const side = page.getByRole('complementary', { name: 'Help and shortcuts' });
    for (const card of [page.getByTestId('home-appointments'), side]) {
      await expect(card.getByText('No upcoming appointments.')).toBeVisible({ timeout: 60_000 });
      const links = card.locator('a[href^="/lvp/appointments"]');
      await expect(links.filter({ hasText: label })).toHaveAttribute('href', href);
      await expect(links.filter({ hasText: other })).toHaveCount(0);
    }
    if (!booking)
      await page.screenshot({ path: `${shots}/r16-home-booking-off.png`, fullPage: true });
  });
}
