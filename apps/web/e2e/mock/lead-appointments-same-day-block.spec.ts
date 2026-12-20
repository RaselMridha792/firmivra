import { expect, test } from '@playwright/test';

// Appointments Review 4 R13: Block same-day rescheduling. The firm turns it on in Settings >
// Appointment Settings (mocks/appointments-scheduling.ts, off by default, as the Owner). In the
// portal (mocks/appointments.ts with sessionStorage `firmivra-mock:same-day-block` = 'on', as
// Jamie Sample) the reschedule picker lists no other time on the appointment's own day and says
// why; another day moves it, and Cancel stays. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

const MESSAGE =
  "Your firm doesn't allow moving an appointment to another time on the same day. Choose another day.";

test('the firm turns Block same-day rescheduling on and off', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/settings/appointments'));
  const card = page.getByTestId('reschedule-card');
  const toggle = card.getByRole('switch', { name: 'Block same-day rescheduling' });
  await expect(toggle).not.toBeChecked({ timeout: 60_000 });
  const save = card.getByRole('button', { name: 'Save Rescheduling' });
  await expect(save).toBeDisabled();

  await toggle.click();
  await expect(toggle).toBeChecked();
  await save.click();
  await expect(card.getByTestId('reschedule-saved')).toContainText(
    'Clients can move an appointment to another day only.',
  );
  await expect(toggle).toBeChecked();
  await expect(save).toBeDisabled();
  await page.screenshot({ path: test.info().outputPath('reschedule-card.png') });

  await toggle.click();
  await save.click();
  await expect(card.getByTestId('reschedule-saved')).toContainText(
    'Clients can move an appointment to any free time.',
  );
  await expect(toggle).not.toBeChecked();
});

test.describe('in the portal, with the block on', () => {
  test.use({ timezoneId: 'America/New_York' });
  // As tumit-portal-appointments: a summer Wednesday, so the mock's next week is past the cutoffs.
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-07-08T12:00:00-04:00'));
    await page.addInitScript(() => sessionStorage.setItem('firmivra-mock:same-day-block', 'on'));
  });

  /** A day of the mock's week ('YYYY-MM-DD'): 0 is next Monday, July 13. */
  const nextWeek = (offset: number) =>
    new Date(Date.UTC(2026, 6, 13 + offset)).toISOString().slice(0, 10);

  test('the picker hides other times that day and says why; another day moves it; Cancel stays', async ({
    page,
  }) => {
    await page.goto(portal('/lvp/appointments'));
    const mine = page.getByTestId('my-appointment');
    await expect(mine).toHaveCount(2, { timeout: 60_000 });
    /** The row whose ⋮ menu names this start ("Tue, Jul 14, 2:00 PM"). */
    const row = (start: RegExp) => mine.filter({ has: page.getByRole('button', { name: start }) });

    // Tuesday 2 PM: its own day lists no time, and says why.
    const tuesday = row(/^Actions for Tue, Jul 14, 2:00 PM/);
    await tuesday.getByRole('button', { name: /^Actions for / }).click();
    await tuesday.getByRole('menuitem', { name: 'Reschedule' }).click();
    await expect(tuesday.getByTestId('same-day-blocked')).toHaveText(MESSAGE);
    await expect(tuesday.getByRole('group', { name: 'Free times' })).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('same-day-blocked.png') });

    // Another day lists its times and moves it.
    await tuesday.getByLabel('Day').fill(nextWeek(2));
    await expect(tuesday.getByTestId('same-day-blocked')).toHaveCount(0);
    await tuesday.getByRole('button', { name: '3:00 PM', exact: true }).click();
    await tuesday.getByRole('button', { name: /^Move to/ }).click();
    await expect(page.getByText('Your appointment was moved.')).toBeVisible();
    await expect(row(/^Actions for Wed, Jul 15, 3:00 PM/)).toHaveCount(1);

    // Cancel stays available.
    const monday = row(/^Actions for Mon, Jul 13, 10:00 AM/);
    await monday.getByRole('button', { name: /^Actions for / }).click();
    await monday.getByRole('menuitem', { name: 'Cancel' }).click();
    await monday.getByRole('button', { name: 'Cancel this appointment' }).click();
    await expect(page.getByText('Your appointment was cancelled.')).toBeVisible();
    await expect(mine).toHaveCount(1);
  });

  test("an email's Reschedule link opens the picker with the same words", async ({ page }) => {
    const id = '0199b6c3-0000-7000-8000-000000000002';
    await page.goto(portal(`/lvp/appointments?action=reschedule&id=${id}`));
    const target = page
      .getByTestId('my-appointment')
      .filter({ has: page.getByRole('button', { name: /^Actions for Tue, Jul 14, 2:00 PM/ }) });
    await expect(target.getByTestId('same-day-blocked')).toHaveText(MESSAGE, { timeout: 60_000 });
  });
});
