// Client Portal Review 3 R17: after a type's reschedule cutoff the client can no longer move the
// appointment online, reads why, and can still cancel. Before it, the menu says until when. Mock
// mode, with the rule set by the mock switch; synthetic data.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const shots = 'e2e/mock/arfan-screenshots/client-portal';
const CLOSED =
  'This appointment can no longer be moved online. You can still cancel, or contact the firm.';

test.describe.configure({ timeout: 180_000 });

async function open(page: Page, rule: string) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(
    (value) => sessionStorage.setItem('firmivra-mock:reschedule-rule', value),
    rule,
  );
  await page.goto(portal('/lvp/appointments'));
  const row = page.getByTestId('my-appointment').first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  return row;
}

test('past the cutoff: no Reschedule, the reason, and Cancel still works', async ({ page }) => {
  const row = await open(page, '720,0');
  await expect(row).toContainText(CLOSED);
  await row.getByRole('button', { name: /^Actions for / }).click();
  await expect(page.getByRole('menuitem', { name: 'Reschedule' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Cancel' })).toBeVisible();
  await page.screenshot({ path: `${shots}/r17-past-cutoff.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  await page.keyboard.press('Escape');

  // Quick Actions finds nothing to reschedule and says so.
  await page.getByRole('button', { name: 'Reschedule an Appointment' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'rescheduled online' })).toBeVisible();

  const before = await page.getByTestId('my-appointment').count();
  await row.getByRole('button', { name: /^Actions for / }).click();
  await page.getByRole('menuitem', { name: 'Cancel' }).click();
  await row.getByRole('button', { name: /^(Yes, cancel|Cancel (this )?appointment)/i }).click();
  await expect(page.getByText('Your appointment was cancelled.')).toBeVisible();
  await expect(page.getByTestId('my-appointment')).toHaveCount(before - 1);
});

test('before the cutoff: the menu says until when, apart from canceling', async ({ page }) => {
  const row = await open(page, '1,0');
  await expect(row).not.toContainText(CLOSED);
  await row.getByRole('button', { name: /^Actions for / }).click();
  await expect(page.getByRole('menuitem', { name: 'Reschedule' })).toBeVisible();
  await expect(row).toContainText(
    /You can reschedule online until .+, and cancel until it starts\./,
  );
});

test('a new time inside the reschedule notice is not offered', async ({ page }) => {
  const row = await open(page, '0,720');
  await row.getByRole('button', { name: /^Actions for / }).click();
  await page.getByRole('menuitem', { name: 'Reschedule' }).click();
  await expect(row.getByRole('button', { name: 'Pick a new time' })).toBeDisabled();
  await expect(row.getByText(/no free times/i)).toBeVisible();
});
