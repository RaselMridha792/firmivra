// R60, the Bookkeeping live check's failed rows: E01a A01 (View All opened a client Activity page
// without the bookkeeping events, and raw codes: "Status changed from NOT_STARTED to OVERDUE",
// "Note added GENERAL", checked in the bookkeeping e2e) and C05 (the Activity card and report versions used the browser's time
// zone). Mock mode, as an Owner. The browser is in Dhaka, the firm in New York, so a time in the
// wrong zone is 10 to 11 hours off.
import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const FIRM_ZONE = 'America/New_York';
/** A raw enum code in a sentence ("NOT_STARTED", "GENERAL", "OVERDUE"). */
const RAW_CODE = /\b(NOT_STARTED|ON_TRACK|NEEDS_ATTENTION|MISSING_DOCUMENTS|OVERDUE|GENERAL)\b/;
const clock = (text: string) => /\d{1,2}:\d{2}\s?[AP]M/.exec(text)?.[0];

test.use({ timezoneId: 'Asia/Dhaka' });

test('E01a A01: the client Activity page lists the bookkeeping events in words, as the card does', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${app}/bookkeeping`);
  await page.getByRole('button', { name: 'Actions for Green Leaf Café LLC' }).click();
  await page.getByRole('menuitem', { name: 'Update Bookkeeping Status' }).click();
  await page.getByRole('dialog').getByLabel('Status').selectOption('OVERDUE');
  await page.getByRole('dialog').getByRole('button', { name: 'Update Status' }).click();
  await expect(page.getByText('Status updated.')).toBeVisible();

  // The card: the status change in words, never its codes.
  await page
    .getByRole('link', { name: /Green Leaf Café LLC/ })
    .first()
    .click();
  const card = page.getByTestId('client-activity');
  const first = card.getByRole('listitem').first();
  await expect(first).toContainText(/Status changed from .+ to Overdue/);
  await expect(card).not.toContainText(RAW_CODE);

  // View All: the client's Activity page has the card's events. (A note's type in words is the
  // bookkeeping e2e's check: the mock's notes do not reach this client.)
  const cardTime = clock(await first.innerText());
  await card.getByRole('link', { name: 'View All' }).click();
  await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}\/activity/, { timeout: 60_000 });
  const activity = page.getByTestId('client-activity');
  const status = activity
    .getByTestId('activity-entry')
    .filter({ hasText: /Status changed from .+ to Overdue/ });
  await expect(status).toHaveCount(1);
  await expect(status).toContainText('Bookkeeping');
  await expect(activity).not.toContainText(RAW_CODE);

  // C05: the card and the page show the same event at the same firm time.
  expect(cardTime).toBeTruthy();
  expect(clock(await status.innerText())).toBe(cardTime);
});

test('C05: report version times are in the firm’s time zone, not the browser’s', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${app}/bookkeeping/reports`);
  await page.getByRole('button', { name: 'Actions for Profit & Loss' }).first().click();
  await page.getByRole('menuitem', { name: 'Figures & Versions' }).click();
  const dialog = page.getByTestId('figures-dialog');
  await expect(dialog.getByTestId('report-totals')).toBeVisible();
  const firmTimes = [0, 60_000].map((ms) =>
    new Date(Date.now() + ms).toLocaleTimeString('en-US', {
      timeZone: FIRM_ZONE,
      hour: 'numeric',
      minute: '2-digit',
    }),
  );
  await page.getByRole('dialog').getByRole('button', { name: 'Generate Version' }).click();
  const versions = dialog.getByTestId('report-versions');
  await expect(versions).toContainText('Version 1');
  const shown = clock(await versions.innerText());
  expect(firmTimes).toContain(shown);
});

const GREEN_SETTINGS = `${app}/bookkeeping/clients/0199c0f0-b100-7000-8000-000000000001?tab=settings`;

test('Settings tab: Staff save what shows in the portal; the cadence and the close day are not theirs', async ({
  page,
}) => {
  await page.addInitScript(() => window.sessionStorage.setItem('fv-mock-role', 'STAFF'));
  await page.goto(GREEN_SETTINGS);
  const tab = page.getByTestId('settings-tab');
  const save = tab.getByRole('button', { name: 'Save Settings' });
  await expect(save).toBeDisabled({ timeout: 60_000 });
  await expect(tab.getByLabel('Report cadence')).toBeDisabled();
  await expect(tab.getByLabel('Close by day of month')).toBeDisabled();
  await expect(tab).toContainText('Only the Owner or an Admin changes the cadence');
  const notes = tab.getByRole('checkbox', { name: 'Notes' });
  await expect(notes).not.toBeChecked();
  await notes.check();
  await save.click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await expect(notes).toBeChecked();
  await expect(save).toBeDisabled();
});

test('Settings tab: a save keeps the firm’s close day unless the client gets its own; Custom asks for the months', async ({
  page,
}) => {
  await page.goto(GREEN_SETTINGS);
  const tab = page.getByTestId('settings-tab');
  const save = tab.getByRole('button', { name: 'Save Settings' });
  const day = tab.getByLabel('Close by day of month');
  await expect(tab.getByText("Follows the firm's default.")).toBeVisible({ timeout: 60_000 });
  const firmDay = await day.inputValue();

  // Another setting saved: the close day still follows the firm's.
  await tab.getByLabel(/^Entered in Firmivra/).check();
  await save.click();
  await expect(save).toBeDisabled();
  await page.getByRole('tab', { name: 'Reports' }).click();
  await page.getByRole('tab', { name: 'Settings' }).click();
  await expect(tab.getByText("Follows the firm's default.")).toBeVisible();

  // A day of its own, then back to the firm's.
  await day.fill('21');
  await save.click();
  await expect(save).toBeDisabled();
  await page.getByRole('tab', { name: 'Reports' }).click();
  await page.getByRole('tab', { name: 'Settings' }).click();
  await expect(day).toHaveValue('21');
  await tab.getByRole('button', { name: 'Use firm default' }).click();
  await save.click();
  await expect(save).toBeDisabled();
  await expect(tab.getByText("Follows the firm's default.")).toBeVisible();
  await expect(day).toHaveValue(firmDay);

  // Custom needs how many months a report covers.
  const months = tab.getByLabel('Months each report covers (1 to 24)');
  await expect(months).toHaveCount(0);
  await tab.getByLabel('Report cadence').selectOption('CUSTOM');
  await months.fill('2');
  await save.click();
  await expect(save).toBeDisabled();
  await page.getByRole('tab', { name: 'Reports' }).click();
  await page.getByRole('tab', { name: 'Settings' }).click();
  await expect(tab.getByLabel('Report cadence')).toHaveValue('CUSTOM');
  await expect(months).toHaveValue('2');
});

test('a period closes from its own screen, and waits while an account is not reconciled', async ({
  page,
}) => {
  const periods = `${app}/bookkeeping/clients/0199c0f0-b100-7000-8000-000000000001?tab=reconciliation`;
  const actions = page.getByRole('group', { name: 'Period actions' });
  const checklist = page.getByTestId('checklist');
  const approval = checklist.getByRole('checkbox', { name: 'Reviewer approval' });

  // Last month is closed with every account reconciled: reopened, it goes through the close again.
  await page.goto(periods);
  await page.getByTestId('period-link').nth(1).click({ timeout: 60_000 });
  await actions.getByRole('button', { name: 'Reopen Period' }).click();
  await page.getByRole('dialog').getByLabel('Reason').fill('Fake: a late entry');
  await page.getByRole('dialog').getByRole('button', { name: 'Reopen' }).click();
  await expect(approval).not.toBeChecked();
  await expect(approval).toBeDisabled();
  await actions.getByRole('button', { name: 'Mark Ready for Review' }).click();
  await actions.getByRole('button', { name: 'Approve' }).click();
  await expect(approval).toBeChecked();
  await actions.getByRole('button', { name: 'Close Period' }).click();
  await expect(page.getByText('Period closed.')).toBeVisible();

  // This month has accounts without a reconciliation: every step ticked, it is still not approved.
  await page.goto(periods);
  await page.getByTestId('period-link').first().click({ timeout: 60_000 });
  await expect(checklist.getByRole('checkbox').first()).toBeVisible();
  for (const box of await checklist.getByRole('checkbox').all()) {
    if (!(await box.isEnabled()) || (await box.isChecked())) continue;
    await box.click();
    await expect(box).toBeChecked();
  }
  await actions.getByRole('button', { name: 'Mark Ready for Review' }).click();
  await actions.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText(/Approve the period's reconciliation for every/)).toBeVisible();
  await expect(approval).not.toBeChecked();
});
