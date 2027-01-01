import { expect, test } from '@playwright/test';

// Communications Review 3 (Tumit, firmivra-team #80) in mock mode (playwright.mock.config.ts, as
// an Owner; the mock answers as the API): R01 Send Test, R02 an announcement's view in the portal,
// R03 a segment whose rule cannot be read, R04 why an automation has no template to choose, R05
// Sent History with no match, R06 the Overview card, R07 Back to Sent History, R08 Review & Send
// for an announcement, R09 hard bounces left out of Resend.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const base = `${app}/communications`;
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('R01: Send Test starts with your own address, and another one says what to do', async ({
  page,
}) => {
  await page.goto(base);
  await page.getByRole('tab', { name: 'Bulk Campaigns' }).click();
  await page.getByRole('link', { name: 'Referral Request' }).click();
  await expect(page.getByTestId('composer')).toBeVisible();
  await page.getByRole('button', { name: 'Send Test' }).first().click();
  const dialog = page.getByTestId('test-dialog');
  const to = dialog.getByLabel('Send a test to');
  await expect(to).toHaveValue('owner@lvp.test');
  await expect(dialog).toContainText('only to your own sign-in address');
  await to.fill('someone@example.test');
  await page.getByRole('dialog').getByRole('button', { name: 'Send Test' }).click();
  await expect(dialog.getByTestId('test-problem')).toContainText(
    'Use your own sign-in address; to see it as a client would, use Preview.',
  );
  await to.fill('owner@lvp.test');
  await expect(dialog.getByTestId('test-problem')).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Send Test' }).click();
  await expect(page.getByText('Test sent to owner@lvp.test.')).toBeVisible();
});

test('R01 follow-up: an SMS profile refusal gives one clear next step', async ({ page }) => {
  await page.addInitScript(() =>
    window.sessionStorage.setItem('fv-mock-communications-state', 'sms-no-profile-phone'),
  );
  await page.goto(base);
  await page.getByRole('tab', { name: 'Bulk Campaigns' }).click();
  await page.getByRole('link', { name: 'Missing Docs Text' }).click();
  await page.getByRole('button', { name: 'Send Test' }).first().click();
  const dialog = page.getByTestId('test-dialog');
  await dialog.getByLabel(/Send a test to/).fill('+14045550147');
  await page.getByRole('dialog').getByRole('button', { name: 'Send Test' }).click();
  await expect(dialog.getByTestId('test-problem')).toHaveText(
    'Add your mobile number to your profile first.',
  );
  await expect(dialog.getByTestId('test-problem')).not.toContainText(
    'Use the mobile number on your profile.',
  );
});

test('R02: an announcement on a portal page counts as viewed once, after a second on screen', async ({
  page,
}) => {
  await page.goto(portal('/lvp/intake'));
  const card = page.getByTestId('announcement-card');
  await expect(card.getByRole('heading', { name: 'Extended Office Hours' })).toBeVisible();
  const views = () =>
    page.evaluate(
      () => (window as unknown as { __fvAnnouncementViews?: string[] }).__fvAnnouncementViews ?? [],
    );
  await expect.poll(views, { timeout: 5_000 }).toEqual(['01a14ebc-7954-75a4-be30-0ba529ae3a01']);
  // Another tab with the same card records nothing more.
  await page
    .getByRole('navigation', { name: 'Portal folders' })
    .getByRole('link', { name: 'Receipts & Invoices' })
    .click();
  await expect(card.getByRole('heading', { name: 'Pay invoices online' })).toBeVisible();
  await expect
    .poll(views, { timeout: 5_000 })
    .toEqual(['01a14ebc-7954-75a4-be30-0ba529ae3a01', '01a14ebc-7954-75a4-be30-0ba529ae3a02']);
  await page.waitForTimeout(1_500);
  expect(await views()).toHaveLength(2);
});

test('R03: a segment whose rule cannot be read says so and is never saved as everyone', async ({
  page,
}) => {
  await page.goto(`${base}?mockState=segment-unreadable`);
  await page.getByRole('tab', { name: 'Segments & Lists' }).click();
  const panel = page.getByTestId('segments-panel');
  const row = panel.getByRole('row', { name: /Tax Preparation Clients/ });
  await expect(row.getByTestId('segment-unreadable')).toContainText('Saved rule cannot be read');
  await page.getByRole('button', { name: 'Actions for Tax Preparation Clients' }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const dialog = page.getByTestId('segment-dialog');
  await expect(dialog.getByTestId('segment-unreadable-notice')).toBeVisible();
  const save = page.getByRole('dialog').getByRole('button', { name: 'Save Segment' });
  // Changing who it is for without new rules is not offered.
  await dialog.getByLabel('Who').selectOption('BOTH');
  await expect(save).toBeDisabled();
  await dialog.getByLabel('Who').selectOption('CLIENTS');
  // Nor is switching Match with no rules (that would be everyone), and the editor never says that
  // everyone is included while the notice says the rule matches nobody.
  await dialog.getByLabel('Match').selectOption('OR');
  await expect(save).toBeDisabled();
  await expect(dialog.getByText('No rules yet: everyone in the group is included.')).toHaveCount(0);
  // New rules fix it.
  await dialog.getByRole('button', { name: 'Add rule' }).click();
  const value = dialog.getByLabel('Value').first();
  if (await value.evaluate((el) => el.tagName === 'SELECT')) await value.selectOption({ index: 1 });
  else await value.fill('GA');
  await save.click();
  await expect(page.getByText('Segment saved.').filter({ visible: true })).toBeVisible();
  await expect(row.getByTestId('segment-unreadable')).toHaveCount(0);
});

test('R04: with no template to choose, the automation says why and links to Templates', async ({
  page,
}) => {
  await page.goto(`${app}/automations/new?mockState=no-automation-templates`);
  await page.getByLabel('Trigger Event *').selectOption({ label: 'Deadline Approaching' });
  await page.getByRole('button', { name: 'Add Action' }).click();
  await page.getByLabel('Action 1', { exact: true }).selectOption('SEND_EMAIL');
  const template = page.getByLabel('Action 1: Email Template *');
  await expect(template.locator('option').first()).toHaveText('No templates available');
  const why = page.getByTestId('template-why');
  await expect(why).toContainText('“Include in Automations” off');
  await expect(why).toContainText('Campaign templates');
  await expect(why).toContainText('are for bulk sends from Communications');
  await expect(why.getByRole('link', { name: 'Open Templates' })).toHaveAttribute(
    'href',
    '/templates',
  );
});

test('R05: a search with no result says so and clears in one step', async ({ page }) => {
  await page.goto(base);
  await page.getByRole('tab', { name: 'Sent History' }).click();
  const list = page.getByTestId('comm-list');
  await expect(list.getByTestId('comm-link').first()).toBeVisible();
  await page.getByLabel('Search communications').fill('zzz no such message');
  await expect(list).toContainText('No matching communications');
  await expect(list).toContainText('No communication matches this search and these filters.');
  await list.getByTestId('comm-clear-filters').click();
  await expect(page.getByLabel('Search communications')).toHaveValue('');
  await expect(list.getByTestId('comm-link').first()).toBeVisible();
});

test('R06: the Overview card reads Build Your Audience and opens segments', async ({ page }) => {
  await page.goto(base);
  const reach = page.getByTestId('reach');
  await expect(reach.getByRole('heading', { name: /Build Your Audience/ })).toBeVisible();
  await expect(reach).toContainText(
    'Create and manage contact groups so each message reaches the right people.',
  );
  await expect(reach.getByTestId('reach-count')).toContainText(/You have \d+ segments? covering/);
  await reach.getByRole('button', { name: 'Manage segments' }).click();
  await expect(page.getByTestId('segments-panel')).toBeVisible();
});

test('R07: Back from a result returns to Sent History with its search', async ({ page }) => {
  await page.goto(base);
  await page.getByRole('tab', { name: 'Sent History' }).click();
  await page.getByLabel('Search communications').fill('Tax');
  await expect(page).toHaveURL(/[?&]tab=sent/);
  await expect(page).toHaveURL(/[?&]q=Tax/);
  const list = page.getByTestId('comm-list');
  await list.getByRole('link', { name: '2026 Tax Season Reminder' }).click();
  await expect(page.getByTestId('result-kpis')).toBeVisible();
  const back = page.getByTestId('back-to-origin');
  await expect(back).toContainText('Back to Sent History');
  // One way back: the page's own breadcrumb steps aside.
  await expect(page.getByRole('link', { name: '← Sent History' })).toHaveCount(0);
  await back.click();
  await expect(page).toHaveURL(/\/communications\?(.*&)?tab=sent/);
  await expect(page.getByRole('tab', { name: 'Sent History' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByLabel('Search communications')).toHaveValue('Tax');
  // Opened straight, the result still has its own way back to Sent History.
  await page.goto(base);
  await page.getByRole('tab', { name: 'Sent History' }).click();
  const href = await list
    .getByRole('link', { name: '2026 Tax Season Reminder' })
    .getAttribute('href');
  await page.goto(`${app}${href!.split('?')[0]}`);
  await page.getByRole('link', { name: '← Sent History' }).click();
  await expect(page).toHaveURL(/\/communications\?tab=sent$/);
});

test('R08: Review & Send for an announcement shows where and when it shows', async ({ page }) => {
  await page.goto(`${base}/new?channel=ANNOUNCEMENT`);
  await expect(page.getByTestId('composer-form')).toBeVisible();
  await page.getByLabel('Announcement Name').fill('Holiday Hours (fake)');
  await page.getByLabel('Title').fill('Holiday hours');
  await page
    .getByTestId('composer-form')
    .getByRole('textbox', { name: /Message/ })
    .fill('We close early on Friday.');
  const window = page.getByTestId('announcement-window');
  // 30 days from today at 5 PM local time, as the datetime-local input takes it.
  const until = new Date();
  until.setDate(until.getDate() + 30);
  const pad = (n: number) => String(n).padStart(2, '0');
  await window
    .getByLabel('Show Until')
    .fill(`${until.getFullYear()}-${pad(until.getMonth() + 1)}-${pad(until.getDate())}T17:00`);
  await window.getByLabel('Where').selectOption({ label: 'Portal dashboard' });
  await page.getByRole('button', { name: 'Choose Recipients' }).click();
  await page.waitForURL(/\/edit$/);
  const modal = page.getByRole('dialog');
  await modal.getByLabel(/All Clients/).check();
  await modal.getByRole('button', { name: /^Apply/ }).click();
  await page
    .getByRole('button', { name: /^Review/ })
    .first()
    .click();
  const review = page.getByTestId('review-dialog');
  await expect(review.getByTestId('review-published')).toHaveText('Immediately, when you send it');
  await expect(review.getByTestId('review-where')).toHaveText('Portal dashboard');
  await expect(review.getByTestId('review-shows-from')).toHaveText('As soon as it is sent');
  await expect(review.getByTestId('review-shows-until')).toContainText(
    until.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
  );
  await expect(review.getByTestId('review-time-zone')).not.toBeEmpty();
  // Lead follow-up R08: typed in the firm's zone, whatever the browser's, and reviewed as typed.
  await expect(review.getByTestId('review-shows-until')).toContainText('5:00 PM');
});

test('R08 follow-up: Show From and Show Until say they are in the firm’s time zone', async ({
  page,
}) => {
  await page.goto(`${base}/new?channel=ANNOUNCEMENT`);
  await expect(page.getByTestId('announcement-zone')).toHaveText(
    "Show From and Show Until are in the firm's time zone, America/New York.",
  );
});

// ----- Lead follow-ups of Dec 16 (firmivra-team #80) -----

test('B01: a role without Communications does not see it in the menu, and is told why', async ({
  page,
}) => {
  await page.addInitScript(() =>
    window.sessionStorage.setItem('fv-mock-no-view', 'COMMUNICATIONS'),
  );
  await page.goto(base);
  await expect(page.getByTestId('comm-error')).toHaveText(
    'Your role does not include Communications. Ask an Owner or Admin if you need access.',
  );
  const menu = page.getByRole('navigation', { name: 'Main' });
  await expect(menu.getByRole('link', { name: 'Tasks' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Communications' })).toHaveCount(0);
});

test('B01: a view-only member sees a result without its write actions', async ({ page }) => {
  await page.addInitScript(() =>
    window.sessionStorage.setItem('fv-mock-no-edit', 'COMMUNICATIONS'),
  );
  await page.goto(`${base}?tab=sent`);
  await page
    .getByTestId('comm-list')
    .getByRole('link', { name: '2026 Tax Season Reminder' })
    .click();
  await expect(page.getByTestId('result-kpis')).toBeVisible();
  const actions = page.getByRole('group', { name: 'Actions' });
  await expect(actions.getByRole('button', { name: 'Export Results' })).toBeVisible();
  for (const name of ['Duplicate', 'Reschedule', 'More actions'])
    await expect(actions.getByRole('button', { name })).toHaveCount(0);
  await expect(page.getByTestId('side-actions')).toHaveCount(0);
  await expect(page.getByText('Save as Template')).toHaveCount(0);
  await expect(page.getByText('Send Follow-Up')).toHaveCount(0);
});

test('B01: a member who may write still has every action on a result', async ({ page }) => {
  await page.goto(`${base}?tab=sent`);
  await page
    .getByTestId('comm-list')
    .getByRole('link', { name: '2026 Tax Season Reminder' })
    .click();
  const side = page.getByTestId('side-actions');
  for (const name of ['Duplicate Campaign', 'Save as Template', 'Send Follow-Up'])
    await expect(side.getByRole('button', { name })).toBeVisible();
});

test('R07 follow-up: an unknown channel or status in the address is left out', async ({ page }) => {
  await page.goto(`${base}?tab=sent&channel=BOGUS&status=NOPE`);
  const list = page.getByTestId('comm-list');
  await expect(list.getByTestId('comm-link').first()).toBeVisible();
  await expect(page.getByText(/not available/)).toHaveCount(0);
});

test('R07 follow-up: filters and page survive the trip to a result and back', async ({ page }) => {
  await page.goto(`${base}?tab=sent&mockState=sent-pagination`);
  const list = page.getByTestId('comm-list');
  await list.getByLabel('Type').selectOption('EMAIL');
  await list.getByLabel('Status').selectOption('SENT');
  await expect(page).toHaveURL(/[?&]channel=EMAIL/);
  await expect(page).toHaveURL(/[?&]status=SENT/);
  await page
    .getByRole('navigation', { name: 'Pagination' })
    .getByRole('button', { name: 'Next' })
    .click();
  await expect(page).toHaveURL(/[?&]page=2/);
  await list.getByRole('link').first().click();
  await page.getByTestId('back-to-origin').click();
  await expect(page.getByTestId('comm-list').getByLabel('Type')).toHaveValue('EMAIL');
  await expect(page.getByTestId('comm-list').getByLabel('Status')).toHaveValue('SENT');
  await expect(page).toHaveURL(/[?&]page=2/);
  await expect(
    page.getByRole('navigation', { name: 'Pagination' }).getByRole('button', { name: 'Page 2' }),
  ).toHaveAttribute('aria-current', 'page');
});

test('R08 follow-up: invalid firm-local times show field errors before save or review', async ({
  page,
}) => {
  await page.goto(`${base}/new?channel=ANNOUNCEMENT`);
  await page.getByLabel('Show From').fill('2026-03-08T02:30');
  await page.getByRole('button', { name: 'Save Draft' }).first().click();
  await expect(page.getByLabel('Show From')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Choose a real date and time.').first()).toBeVisible();
  await expect(page).toHaveURL(/\/communications\/new\?channel=ANNOUNCEMENT/);

  await page.goto(`${base}/new?channel=SMS`);
  await page.getByLabel('Schedule for Later').check();
  await page.getByLabel('Date').fill('2026-03-08');
  await page.getByRole('textbox', { name: 'Time' }).fill('02:30');
  await page
    .getByRole('group', { name: 'Top actions' })
    .getByRole('button', { name: 'Review & Schedule' })
    .click();
  await expect(page.getByRole('textbox', { name: 'Time' })).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Choose a real date and time.').first()).toBeVisible();
  await expect(page.getByTestId('review-dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/communications\/new\?channel=SMS/);
});

test('R05 follow-up: with nothing sent yet, the list says so and offers no clearing', async ({
  page,
}) => {
  await page.addInitScript(() => window.sessionStorage.setItem('fv-mock-empty', 'communications'));
  await page.goto(`${base}?tab=sent`);
  const list = page.getByTestId('comm-list');
  await expect(list).toContainText('Nothing here yet');
  await expect(list).toContainText('Communications of this kind will appear here.');
  await expect(list.getByTestId('comm-clear-filters')).toHaveCount(0);
});

test('R09: Resend takes only temporary failures; a permanent bounce waits for a new address', async ({
  page,
}) => {
  await page.goto(base);
  await page.getByRole('tab', { name: 'Sent History' }).click();
  await page
    .getByTestId('comm-list')
    .getByRole('link', { name: '2026 Tax Season Reminder' })
    .click();
  await expect(page.getByTestId('result-kpis')).toBeVisible();
  const soft = await page
    .getByText(/^Bounced for now \(mailbox full or busy\): \d+$/)
    .first()
    .textContent();
  await expect(page.getByText(/^Bounced: the address does not work: \d+$/).first()).toBeVisible();
  const softCount = Number(soft!.split(': ').pop());
  await expect(
    page.getByRole('button', {
      name: `Resend to ${softCount} Failed ${softCount === 1 ? 'Recipient' : 'Recipients'}`,
    }),
  ).toBeVisible();
  await expect(page.getByTestId('hard-bounce-note')).toContainText(
    'bounced for good and are left out of Resend',
  );
});
