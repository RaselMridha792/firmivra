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
