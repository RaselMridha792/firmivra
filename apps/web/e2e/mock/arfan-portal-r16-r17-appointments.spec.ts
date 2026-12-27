import { expect, test } from '@playwright/test';

// Client Portal Review 3 R16 and R17 on the client's Appointments page, in mock mode as Jamie
// Sample: next week has Monday 10 AM and Tuesday 2 PM, and a cancelled Wednesday. The browser and
// clock match the mock's fixed zone, as in tumit-portal-appointments.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const url = `http://portal.localhost:${port}/lvp/appointments`;

test.use({ timezoneId: 'America/New_York' });
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date('2026-07-08T12:00:00-04:00')));

test('R16: a cancelled appointment leaves the list and stays in the history; a booking names who it is with', async ({
  page,
}) => {
  await page.goto(url);
  const mine = page.getByTestId('my-appointment');
  await expect(mine).toHaveCount(2);
  // The cancelled Wednesday is counted, but is not among the appointments.
  await expect(page.getByTestId('appointment-stat').filter({ hasText: 'Cancelled' })).toContainText(
    '1',
  );
  await expect(page.getByTestId('past-appointment')).toHaveCount(0);

  await page.getByRole('button', { name: 'Schedule an Appointment' }).first().click();
  await page.getByRole('button', { name: /Tax consultation/ }).click();
  await page.getByLabel('Day').fill('2026-07-13');
  await page.getByRole('button', { name: '11:00 AM', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(page.getByText(/^Booked: Tax consultation with Sam Staff, /)).toBeVisible();
  // Reserved and confirmed at once: nothing asks the client to confirm it.
  const booked = mine.filter({ hasText: '11:00 AM' });
  await expect(booked).toContainText('Booked');
  await expect(booked.getByRole('button', { name: 'Confirm Appointment' })).toHaveCount(0);

  await booked.getByRole('button', { name: /^Actions for / }).click();
  await booked.getByRole('menuitem', { name: 'Cancel' }).click();
  await booked.getByRole('button', { name: 'Cancel this appointment' }).click();
  await expect(page.getByText('Your appointment was cancelled.')).toBeVisible();
  await expect(mine).toHaveCount(2);
  await expect(page.getByTestId('past-appointment')).toHaveCount(0);

  await page.getByRole('button', { name: 'View All' }).click();
  const history = page.getByRole('dialog', { name: 'Appointment History' });
  await expect(history.getByText('Cancelled', { exact: true })).toHaveCount(2);
});

test('R17: a move that fails says why and keeps the original appointment', async ({ page }) => {
  await page.goto(url);
  const tuesday = page.getByTestId('my-appointment').filter({ hasText: 'Tue' });
  await tuesday.getByRole('button', { name: /^Actions for / }).click();
  await tuesday.getByRole('menuitem', { name: 'Reschedule' }).click();
  // The mock lists Monday 10 AM though the client is busy then, and refuses it as the API does.
  await tuesday.getByLabel('Day').fill('2026-07-13');
  await tuesday.getByRole('button', { name: '10:00 AM', exact: true }).click();
  await tuesday.getByRole('button', { name: /^Move to/ }).click();
  await expect(tuesday.getByRole('alert')).toHaveText(
    'Someone just booked that time. Please pick another one.',
  );
  await expect(page.getByText('Your appointment was moved.')).toHaveCount(0);
  await page.getByRole('link', { name: 'My Profile' }).click();
  await page.getByRole('link', { name: 'Appointments' }).click();
  await expect(page.getByTestId('my-appointment')).toHaveCount(2);
  await expect(tuesday).toContainText('2:00 PM');
});

test('R17: an appointment that has started offers no Cancel; the next one still does', async ({
  page,
}) => {
  await page.goto(url);
  const mine = page.getByTestId('my-appointment');
  await expect(mine).toHaveCount(2);
  // Ten minutes into Monday's half hour.
  await page.clock.setFixedTime(new Date('2026-07-13T10:10:00-04:00'));
  await page.getByRole('link', { name: 'My Profile' }).click();
  await page.getByRole('link', { name: 'Appointments' }).click();
  const monday = mine.filter({ hasText: '10:00 AM' });
  await expect(monday).toContainText(
    'This appointment has started. To change it, please contact us.',
  );
  await expect(monday).toContainText('In Progress');
  await expect(monday.getByRole('button', { name: /^Actions for / })).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel an Appointment' }).click();
  await expect(
    mine.filter({ hasText: '2:00 PM' }).getByRole('button', { name: 'Cancel this appointment' }),
  ).toBeVisible();
  await expect(monday.getByRole('button', { name: 'Cancel this appointment' })).toHaveCount(0);
});
