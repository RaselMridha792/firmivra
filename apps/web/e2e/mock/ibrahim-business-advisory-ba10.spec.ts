import { expect, test } from '@playwright/test';

// Business Advisory Review 3 BA-10 (Meeting recurrence and conflicts), in mock mode as the Owner
// (mocks/appointments-scheduling.ts): a repeating meeting lists its dates and count before it is
// booked, each checked for conflicts; the draft stays while the dates are checked, and a clash
// still needs Book Anyway with a reason (Owner or Admin) when it can be overridden.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.beforeEach(async ({ page }) => {
  // The mock's bookings are at a fixed -04:00 offset.
  await page.clock.setFixedTime(new Date('2026-10-14T12:00:00-04:00'));
  await page.setViewportSize({ width: 1440, height: 1100 });
});

test('BA-10: a weekly series shows its dates and count before booking', async ({ page }) => {
  await page.goto(app('/calendar/new'));
  await expect(page.getByLabel('Client / Lead *')).toBeVisible({ timeout: 60_000 });
  await page.getByLabel('Date *').fill('2026-10-19');
  await page.getByLabel('Start Time *').selectOption('09:00');
  const recurrence = page.getByTestId('recurrence');
  await recurrence.getByLabel('Repeat').selectOption('WEEKLY');
  const days = recurrence.getByTestId('repeat-weekdays');
  await days.getByLabel('Mon').check();
  await days.getByLabel('Wed').check();
  await recurrence.getByLabel('Occurrences').selectOption('4');
  const dates = recurrence.getByTestId('series-dates');
  await expect(dates.getByTestId('series-count')).toHaveText('4 appointments', {
    timeout: 30_000,
  });
  await expect(dates.getByRole('listitem')).toHaveText([
    'Mon, Oct 19, 2026, 9:00 AM',
    'Wed, Oct 21, 2026, 9:00 AM',
    'Mon, Oct 26, 2026, 9:00 AM',
    'Wed, Oct 28, 2026, 9:00 AM',
  ]);
  // Ends on a date: the list follows it.
  await recurrence.getByLabel('Ends').selectOption('UNTIL');
  await recurrence.getByLabel('End date').fill('2026-10-23');
  await expect(dates.getByTestId('series-count')).toHaveText('2 appointments');
  await expect(page.getByTestId('appointment-summary')).toContainText(
    'Every week on Mon, Wed, until Oct 23, 2026',
  );
});

test('BA-10: a date in the series that clashes is marked before booking, and the clash is checked again on save', async ({
  page,
}) => {
  // The mock's Kendra Gill already has Thursday Oct 15, 11:00 AM to noon.
  await page.goto(app('/calendar/new'));
  await expect(page.getByLabel('Client / Lead *')).toBeVisible({ timeout: 60_000 });
  await page.getByLabel('Client / Lead *').fill('Kendra');
  await page
    .getByTestId('contact-results')
    .getByRole('button', { name: /Kendra Gill/ })
    .click();
  await page.getByLabel('Appointment Type *').selectOption({ label: 'Follow-Up' });
  await page.getByLabel('Date *').fill('2026-10-14');
  await page.getByLabel('Start Time *').selectOption('11:00');
  const recurrence = page.getByTestId('recurrence');
  await recurrence.getByLabel('Repeat').selectOption('DAILY');
  await recurrence.getByLabel('Occurrences').selectOption('3');
  const dates = recurrence.getByTestId('series-dates');
  await expect(dates.getByTestId('series-count')).toHaveText('3 appointments · 1 with a conflict', {
    timeout: 30_000,
  });
  await expect(dates.getByRole('listitem').nth(1)).toContainText('Thu, Oct 15, 2026, 11:00 AM');
  await expect(dates.getByRole('listitem').nth(1)).toContainText('Conflict');
  await expect(dates.getByRole('listitem').nth(0)).not.toContainText('Conflict');
  // The save checks again: a client already booked then can't be overridden.
  await page.getByRole('button', { name: 'Schedule Appointment' }).click();
  await expect(page.getByTestId('schedule-error')).toContainText(
    'This client already has an appointment at this time',
    { timeout: 30_000 },
  );
  await expect(page.getByRole('button', { name: 'Book Anyway' })).toHaveCount(0);
  // The draft is kept: the entries are all still there to change.
  await expect(page.getByLabel('Client / Lead *')).toHaveValue(/Kendra Gill/);
  await expect(recurrence.getByLabel('Occurrences')).toHaveValue('3');
  // Moved off the clash, the series is clear.
  await page.getByLabel('Start Time *').selectOption('09:00');
  await expect(dates.getByTestId('series-count')).toHaveText('3 appointments');
});
