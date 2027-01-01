import { expect, type Page, test } from '@playwright/test';

// Compliance & Deadlines Review 3 (firmivra-team #91): client schedules by service (D01), the
// reminders a deadline takes from the firm default (D04) and Send Reminder Now, in mock mode as an
// Owner and as the client. Fixed future dates only. The mock's store lives for one page load, so
// each test moves by in-app links after its first page.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/compliance`;
const profile = `http://portal.localhost:${port}/lvp/profile`;
/** Set to a folder to keep a picture of each state (desktop and 390 px). */
const shots = process.env['SHOTS_DIR'];
const shot = async (page: Page, name: string) => {
  if (!shots) return;
  const wide = page.viewportSize();
  await page.screenshot({ path: `${shots}/${name}-desktop.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${shots}/${name}-390.png`, fullPage: true });
  if (wide) await page.setViewportSize(wide);
};
const fits = async (page: Page) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1440, height: 1000 });
};

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
});

/** Adds a deadline through the form and lands on its page. */
async function add(
  page: Page,
  name: string,
  { type = 'BOOKKEEPING', client = 'Acme Widgets LLC (fake)', visible = false } = {},
) {
  await page.goto(`${base}/new`);
  await page.getByLabel('Deadline Name *').fill(name);
  await page.locator('#df-type').selectOption(type);
  const id = await page
    .locator('#df-client option', { hasText: client })
    .first()
    .getAttribute('value');
  await page.locator('#df-client').selectOption(id!);
  await page.locator('#df-due').fill('2031-05-20');
  if (visible) await page.getByLabel('Add to client portal (visible to client)').check();
  await page.getByTestId('deadline-save').click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('deadline-headline')).toBeVisible();
}

const assign = async (page: Page) => {
  await page.getByRole('button', { name: 'Reassign' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Assign to').selectOption({ index: 1 });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
};

test('D01: the target follows the client, then the firm, and never moves the due date', async ({
  page,
}) => {
  // Acme chose the 10th in the portal; the firm's default for bookkeeping is the 15th.
  await add(page, 'D01 Monthly Books');
  const card = page.getByTestId('detail-target');
  await expect(card).toContainText('May 10, 2031');
  await expect(card).toContainText("Client's portal preference");
  await expect(card).toContainText('Monthly, by the 10th of every month');
  await expect(card).toContainText('May 20, 2031');
  await expect(page.getByTestId('headline-official')).toHaveText('May 20, 2031');
  await expect(page.getByTestId('headline-target')).toHaveText('May 10, 2031');
  await expect(page.getByTestId('headline-target-basis')).toHaveText("Client's portal preference.");
  await shot(page, 'd01-target');
  await fits(page);

  // The firm's own schedule for the client is kept, but the client's preference still counts.
  await card.getByRole('button', { name: 'Client Schedules' }).click();
  const dialog = page.getByRole('dialog', { name: 'Client Schedules' });
  const books = dialog.getByTestId('schedule-row').filter({ hasText: 'Bookkeeping' });
  await expect(books).toContainText('In use now: Monthly, by the 10th of every month');
  await books.getByLabel('How often for Bookkeeping').selectOption('QUARTERLY');
  await books.getByLabel('By which day for Bookkeeping').selectOption('31');
  await books.getByRole('button', { name: 'Save Schedule' }).click();
  await expect(books.getByText('Saved.')).toBeVisible();
  await expect(books).toContainText('In use now: Monthly, by the 10th of every month');
  // Annual tax has no default and no choice of the client's: what the team sets counts.
  const tax = dialog.getByTestId('schedule-row').filter({ hasText: 'Annual Tax Preparation' });
  await expect(tax).toContainText("In use now: The authority's date");
  await tax.getByLabel('How often for Annual Tax Preparation').selectOption('ANNUAL');
  await tax.getByRole('button', { name: 'Save Schedule' }).click();
  await expect(tax).toContainText("Client's schedule, set by your team");
  await shot(page, 'd01-client-schedules');
  await fits(page);
});

test('D01: a client with no schedule follows the firm default as it changes', async ({ page }) => {
  await add(page, 'D01 Payroll', { type: 'PAYROLL' });
  const card = page.getByTestId('detail-target');
  await expect(card).toContainText("The authority's date");
  await expect(card).toContainText('No schedule is on file for this service');
  await expect(page.getByTestId('headline-target')).toContainText('Same as the official due date');

  await card.getByRole('button', { name: 'Firm Defaults' }).click();
  const dialog = page.getByRole('dialog', { name: 'Firm Default Schedules' });
  const payroll = dialog.getByTestId('schedule-row').filter({ hasText: 'Payroll' });
  await payroll.getByLabel('How often for Payroll').selectOption('MONTHLY');
  await payroll.getByLabel('By which day for Payroll').selectOption('5');
  await payroll.getByRole('button', { name: 'Save Schedule' }).click();
  await expect(payroll.getByText('Saved.')).toBeVisible();
  await shot(page, 'd01-firm-defaults');
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await expect(card).toContainText('May 5, 2031');
  await expect(card).toContainText('Firm default for this service');

  // A day after the due date: the target is the due date, never later.
  await card.getByRole('button', { name: 'Firm Defaults' }).click();
  await payroll.getByLabel('By which day for Payroll').selectOption('31');
  await payroll.getByRole('button', { name: 'Save Schedule' }).click();
  await expect(payroll.getByText('Saved.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await expect(card).toContainText('The scheduled day comes after the official due date');
  await expect(page.getByTestId('headline-target')).toContainText('May 20, 2031');
});

test('D01: the target is never after the date the team chose on the deadline', async ({ page }) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Deadline Name *').fill('D01 Early Payroll');
  await page.locator('#df-type').selectOption('PAYROLL');
  const id = await page
    .locator('#df-client option', { hasText: 'Acme Widgets LLC (fake)' })
    .first()
    .getAttribute('value');
  await page.locator('#df-client').selectOption(id!);
  await page.getByLabel('Government / Statutory').check();
  await page.locator('#df-due').fill('2031-05-12');
  await page.getByLabel('Statutory due date').fill('2031-05-20');
  await page
    .getByLabel('Reason for changing the statutory date *')
    .fill('The team files a week early (fake)');
  await page.getByTestId('deadline-save').click();
  await expect(page.getByTestId('headline-official')).toHaveText('May 20, 2031');

  const card = page.getByTestId('detail-target');
  const setDefault = async (day: string) => {
    await card.getByRole('button', { name: 'Firm Defaults' }).click();
    const dialog = page.getByRole('dialog', { name: 'Firm Default Schedules' });
    const row = dialog.getByTestId('schedule-row').filter({ hasText: 'Payroll' });
    await row.getByLabel('How often for Payroll').selectOption('MONTHLY');
    await row.getByLabel('By which day for Payroll').selectOption(day);
    await row.getByRole('button', { name: 'Save Schedule' }).click();
    await expect(row.getByText('Saved.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).last().click();
  };
  // A schedule day before the team's own date counts; one after it does not.
  await setDefault('5');
  await expect(card).toContainText('May 5, 2031');
  await expect(card).toContainText('Firm default for this service');
  await setDefault('15');
  await expect(page.getByTestId('headline-target')).toHaveText('May 12, 2031');
  await expect(page.getByTestId('headline-target-basis')).toHaveText(
    'The due date your firm set on this deadline.',
  );
  await expect(card).toContainText('The due date your firm set on this deadline');
  await expect(card).toContainText('Monthly, by the 15th of every month');
  await expect(card).toContainText('so the target is that date');
  await shot(page, 'd01-firm-date');
  await fits(page);
});

test('D01: Staff read the firm defaults and cannot change them', async ({ page }) => {
  await page.addInitScript(() => window.sessionStorage.setItem('fv-mock-role', 'STAFF'));
  await page.goto(base);
  const first = page.locator('a[href^="/compliance/0"]').first();
  await first.click();
  const card = page.getByTestId('detail-target');
  await card.getByRole('button', { name: 'Firm Defaults' }).click();
  const dialog = page.getByRole('dialog', { name: 'Firm Default Schedules' });
  await expect(dialog).toContainText('Only Owners and Admins can change these.');
  await expect(dialog.getByTestId('schedule-row').first()).toBeVisible();
  await expect(dialog.getByLabel('How often for Bookkeeping')).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Save Schedule' })).toHaveCount(0);
  await shot(page, 'd01-firm-defaults-staff');
});

test('D01: the client sets and removes a preference in My Profile', async ({ page }) => {
  await page.goto(profile);
  const card = page.getByTestId('service-schedule-card');
  await expect(card).toBeVisible({ timeout: 60_000 });
  const tax = card.getByTestId('schedule-row').filter({ hasText: 'Annual Tax Preparation' });
  await expect(tax.getByTestId('schedule-text')).toContainText('No preference');
  await expect(tax.getByRole('button', { name: 'Save Schedule' })).toBeDisabled();
  await tax.getByLabel('How often for Annual Tax Preparation').selectOption('ANNUAL');
  await tax.getByLabel('By which day for Annual Tax Preparation').selectOption('20');
  await tax.getByRole('button', { name: 'Save Schedule' }).click();
  await expect(tax.getByText('Saved.')).toBeVisible();
  await expect(tax).toContainText('Once a year, by the 20th of January');
  await shot(page, 'd01-portal');
  await fits(page);
  await tax.getByLabel('How often for Annual Tax Preparation').selectOption('');
  await tax.getByRole('button', { name: 'Save Schedule' }).click();
  await expect(tax.getByTestId('schedule-text')).toContainText('No preference');
  await expect(tax.getByText('Saved.')).toBeVisible();
});

test('D04: a deadline follows the firm default until it has reminders of its own', async ({
  page,
}) => {
  await add(page, 'D04 Inherits');
  const card = page.getByTestId('detail-reminders');
  const source = card.getByTestId('reminder-source');
  await expect(source).toHaveText('Inherited from the firm default');
  const inherited = await card.locator('li').allInnerTexts();
  expect(inherited.length).toBeGreaterThan(0);
  await expect(card.getByRole('button', { name: 'Use Firm Default' })).toHaveCount(0);
  await shot(page, 'd04-inherited');

  // The Owner changes the firm default: the open deadline follows it.
  const openSettings = async () => {
    await page.getByRole('link', { name: 'Compliance & Deadlines' }).first().click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    return page.getByRole('dialog', { name: 'Compliance Settings' });
  };
  const back = async () => {
    const allDeadlines = page.getByRole('tab', { name: 'All Deadlines' });
    await allDeadlines.click();
    await expect(allDeadlines).toHaveAttribute('aria-selected', 'true');
    await page.getByPlaceholder('Deadline, client or form').fill('D04 Inherits');
    await page.getByRole('link', { name: 'D04 Inherits' }).first().click();
    await expect(source).toBeVisible();
  };
  const setFirst = async (days: string) => {
    const settings = await openSettings();
    await expect(settings.getByTestId('default-reminders-hint')).toContainText(
      'Open deadlines that use the firm default follow this change.',
    );
    await settings.getByTestId('reminders').getByRole('spinbutton').first().fill(days);
    await settings.getByRole('button', { name: /^Save/ }).click();
    await expect(settings).toBeHidden();
    await back();
  };
  await setFirst('45');
  await expect(card).toContainText('45 days before');

  // Its own reminders replace the default, and a later change leaves them alone.
  await card.getByRole('button', { name: 'Edit Reminders' }).click();
  const edit = page.getByRole('dialog');
  await edit.getByRole('spinbutton').first().fill('3');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(source).toHaveText('Set on this deadline: they replace the firm default');
  await expect(card).toContainText('3 days before');
  await setFirst('60');
  await expect(card).toContainText('3 days before');
  await expect(card).not.toContainText('60 days before');
  await shot(page, 'd04-own');

  // Removed, the default as it is now comes back.
  await card.getByRole('button', { name: 'Use Firm Default' }).click();
  await expect(source).toHaveText('Inherited from the firm default');
  await expect(card).toContainText('60 days before');
  await expect(card).not.toContainText('3 days before');
});

test('D04: the form shows the default it uses, or its own reminders', async ({ page }) => {
  await page.goto(`${base}/new`);
  const own = page.getByLabel('Use the firm default reminders');
  await expect(own).toBeChecked();
  await expect(page.getByTestId('default-reminders').locator('li').first()).toBeVisible();
  await own.uncheck();
  await expect(page.getByTestId('default-reminders')).toHaveCount(0);
  await expect(page.getByTestId('reminders').getByRole('spinbutton').first()).toBeVisible();
  await own.check();
  await expect(page.getByTestId('reminders')).toHaveCount(0);
  await page.getByTestId('default-reminders').scrollIntoViewIfNeeded();
  await shot(page, 'd04-form');
  await fits(page);
});

test('Send Reminder Now: nobody assigned means nothing can be sent, and it says why', async ({
  page,
}) => {
  await add(page, 'RN Unassigned');
  await page.getByRole('button', { name: 'Send Reminder Now' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send Reminder Now' });
  await expect(dialog.getByTestId('reminder-blocked')).toContainText(
    'Nobody is assigned to this deadline',
  );
  await expect(dialog.getByTestId('reminder-send')).toBeDisabled();
  await shot(page, 'now-blocked');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
});

test('Send Reminder Now: shows who and how, adds the client only when chosen, sends once', async ({
  page,
}) => {
  await add(page, 'RN Visible', { visible: true });
  await assign(page);
  const before = await page.getByTestId('detail-reminders').locator('li').allInnerTexts();
  await page.getByRole('button', { name: 'Send Reminder Now' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send Reminder Now' });
  const people = dialog.getByTestId('reminder-recipient');
  await expect(people).toHaveCount(1);
  await expect(people.first()).toContainText('assigned team member');
  await expect(people.first()).toContainText('In-app notification');
  await expect(people.first()).toContainText('Email to ');
  const client = dialog.getByLabel('Also remind the client (Acme Widgets LLC (fake))');
  await expect(client).not.toBeChecked();
  await client.check();
  await expect(people).toHaveCount(2);
  await expect(people.nth(1)).toContainText('main portal login');
  await expect(people.nth(1)).toContainText('Email to main.login@client.test');
  await shot(page, 'now-preview');
  await fits(page);

  await dialog.getByTestId('reminder-send').dblclick();
  await expect(dialog.getByTestId('reminder-result')).toContainText('Reminder sent.');
  await expect(dialog.getByTestId('reminder-result').locator('li')).toHaveCount(4);
  await expect(dialog.getByTestId('reminder-send')).toHaveCount(0);
  await expect(dialog.getByTestId('reminder-history').locator('li')).toHaveCount(4);
  await shot(page, 'now-sent');
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  // The regular reminders are as they were.
  expect(await page.getByTestId('detail-reminders').locator('li').allInnerTexts()).toEqual(before);
});

test('Send Reminder Now: the reminders sent on schedule are in the history too', async ({
  page,
}) => {
  await add(page, 'RN Scheduled');
  await assign(page);
  await page.evaluate(() =>
    window.sessionStorage.setItem('firmivra-mock:compliance-schedule-ran', 'on'),
  );
  await page.getByRole('button', { name: 'Send Reminder Now' }).click();
  const history = page.getByRole('dialog').getByTestId('reminder-history');
  await expect(history).toContainText('Sent before');
  await expect(history.locator('li')).toHaveCount(2);
  await expect(history.locator('li').first()).toContainText('scheduled reminder');
  await expect(history.locator('li').first()).toContainText('Sent');
  await shot(page, 'now-scheduled-history');
  await fits(page);
});

test('Send Reminder Now: a deadline hidden from the client cannot reach them', async ({ page }) => {
  await add(page, 'RN Hidden');
  await assign(page);
  await page.getByRole('button', { name: 'Send Reminder Now' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send Reminder Now' });
  await expect(dialog.getByTestId('reminder-client-blocked')).toContainText(
    'this deadline is not visible to them',
  );
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(dialog.getByTestId('reminder-send')).toBeEnabled();
});

const otherPerson = (page: Page) =>
  page.evaluate(() => sessionStorage.setItem('firmivra-mock:compliance-other-person', 'on'));

test('Send Reminder Now: opened again after a reassignment, it shows the new person', async ({
  page,
}) => {
  await add(page, 'RN Reassigned');
  await assign(page);
  const open = page.getByRole('button', { name: 'Send Reminder Now' });
  const dialog = page.getByRole('dialog', { name: 'Send Reminder Now' });
  const people = dialog.getByTestId('reminder-recipient');
  await open.click();
  await expect(people).toHaveCount(1);
  await expect(people).not.toContainText('Nora Newowner');
  await otherPerson(page);
  await dialog.getByTestId('reminder-send').click();
  await expect(dialog.getByRole('alert')).toContainText('Who gets this reminder changed');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await open.click();
  await expect(people).toContainText('Nora Newowner (fake)');
  await dialog.getByTestId('reminder-send').click();
  await expect(dialog.getByTestId('reminder-result')).toContainText('Reminder sent.');
});

test('D01: a default someone else saved replaces what the dialog showed', async ({ page }) => {
  await add(page, 'D01 Two People', { type: 'PAYROLL' });
  const open = page.getByRole('button', { name: 'Firm Defaults' });
  const dialog = page.getByRole('dialog', { name: 'Firm Default Schedules' });
  const row = dialog.getByTestId('schedule-row').filter({ hasText: 'Payroll' });
  await open.click();
  await expect(row.getByTestId('schedule-text')).toContainText('No firm default');
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await otherPerson(page);
  // Any change of this page makes its data stale, so the dialog shows the old copy, then the new.
  await assign(page);
  await open.click();
  await expect(row.getByLabel('How often for Payroll')).toHaveValue('QUARTERLY');
  await expect(row.getByLabel('By which day for Payroll')).toHaveValue('20');
  await expect(row.getByRole('button', { name: 'Save Schedule' })).toBeDisabled();
});
