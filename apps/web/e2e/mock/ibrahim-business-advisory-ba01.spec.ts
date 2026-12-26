import { expect, test } from '@playwright/test';

// Business Advisory Review 3 BA-01 (Appointments), in mock mode as the Owner
// (mocks/business-advisory.ts and mocks/appointments.ts): a canceled advisory meeting stays on the
// client's Meetings tab marked Canceled, and Schedule Meeting from Advisory opens Schedule
// Appointment with the required Appointment Type already chosen.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const client = (n: number, tab: string) =>
  `http://app.localhost:${port}/business-advisory/clients/0199c0f1-a200-7000-8000-${String(n).padStart(12, '0')}/${tab}`;
const SECOND = 2;

test('BA-01: a canceled advisory meeting shows its Canceled status on the meeting row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(client(SECOND, 'meetings'));
  const past = page.getByRole('table', { name: 'Past meetings' });
  const canceled = past.getByRole('row').filter({ hasText: 'Cash Flow Check-In' });
  await expect(canceled.getByTestId('meeting-status')).toHaveText('Canceled', {
    timeout: 60_000,
  });
  // The upcoming one is still Scheduled, with its actions.
  const upcoming = page.getByTestId('upcoming-meeting').first();
  await expect(upcoming.getByTestId('meeting-status')).toHaveText('Scheduled');
  await expect(upcoming.getByRole('link', { name: /^Reschedule: / })).toBeVisible();
});

test('BA-01: Schedule Meeting from Advisory preselects the advisory appointment type', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(client(SECOND, 'meetings'));
  await page
    .getByTestId('tab-upcoming-meetings')
    .getByRole('link', { name: 'Schedule Meeting' })
    .click({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/calendar\/new\?/);
  const type = page.getByLabel('Appointment Type *');
  await expect(type).toBeVisible({ timeout: 60_000 });
  // The required field is filled in, never left on "Select appointment type...".
  await expect(type).not.toHaveValue('');
  await expect(page.getByLabel('Related Service')).not.toHaveValue('');
});
