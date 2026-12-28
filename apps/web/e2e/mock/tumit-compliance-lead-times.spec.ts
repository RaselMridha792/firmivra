import { FirmSettingPolicyItem, FirmSettingPolicyList, SETTING_CATALOG } from '@firmivra/types';
import { expect, test, type Page } from '@playwright/test';

// Compliance & Deadlines Review 3 (firmivra-team #91) in mock mode, as an Owner: P18 / D05 the
// payroll and tax payment lead times and the internal target next to each official due date, and
// D03 the firm's audit history period. The setting policies API has no mock, so the spec answers it
// from the published contract. Fixed future dates; synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const API = '**/api/v1/business/setting-policies';
const SHOTS = process.env['LEAD_SHOTS'];

const LEAD = 'tax_payment.lead_business_days';
const CUTOFF = 'tax_payment.cutoff_time';
const HISTORY = 'audit.retention_days';

type Policy = NonNullable<FirmSettingPolicyItem['policy']>;
interface Sent {
  path: 'set' | 'reset';
  key: string;
  value?: string | number;
  version: number | null;
}

/** The setting policies API, kept in the test; `conflictOn` answers 409 once for a key. */
async function mockPolicies(page: Page, conflictOn?: string) {
  const saved = new Map<string, Policy>();
  const sent: Sent[] = [];
  let conflict = conflictOn;
  const item = (e: (typeof SETTING_CATALOG)[number]) =>
    FirmSettingPolicyItem.parse({
      ...e,
      modules: [...e.modules],
      restriction: null,
      policy: saved.get(e.key) ?? null,
    });
  const one = (key: string) => item(SETTING_CATALOG.find((e) => e.key === key)!);
  const store = (key: string, value: string | number, updatedBy: string) =>
    saved.set(key, {
      value,
      locked: false,
      version: (saved.get(key)?.version ?? 0) + 1,
      updatedAt: '2026-12-27T10:00:00.000Z',
      updatedBy,
    });
  await page.route(API, async (route) => {
    if (route.request().method() !== 'PUT') {
      return route.fulfill({
        json: FirmSettingPolicyList.parse({ items: SETTING_CATALOG.map(item) }),
      });
    }
    const body = route.request().postDataJSON() as {
      key: string;
      value: string | number;
      version: number | null;
    };
    if (conflict === body.key) {
      conflict = undefined;
      store(body.key, 9, 'Another Admin');
      return route.fulfill({
        status: 409,
        json: { error: { code: 'SAVE_CONFLICT', message: 'Someone saved this setting' } },
      });
    }
    sent.push({ path: 'set', key: body.key, value: body.value, version: body.version });
    store(body.key, body.value, 'Fake Owner');
    return route.fulfill({ json: one(body.key) });
  });
  await page.route(`${API}/reset`, async (route) => {
    const body = route.request().postDataJSON() as { key: string; version: number };
    sent.push({ path: 'reset', ...body });
    saved.delete(body.key);
    await route.fulfill({ json: one(body.key) });
  });
  return sent;
}

/** The lead times the Compliance mock works out its targets with (mocks/lead-times.ts). */
const leadTimes = (page: Page, value: object) =>
  page.addInitScript(
    (v) => sessionStorage.setItem('firmivra-mock:lead-times', v),
    JSON.stringify(value),
  );

async function addDeadline(
  page: Page,
  d: { name: string; type: string; dueOn: string; paymentDueOn?: string },
) {
  await page.goto(app('/compliance/new'));
  await page.getByLabel('Deadline Name *').fill(d.name);
  await page.getByLabel('Client', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Deadline Type').selectOption(d.type);
  await page.getByLabel('Government / Statutory').check();
  await page.locator('#df-due').fill(d.dueOn);
  if (d.paymentDueOn) await page.getByLabel('Payment Due Date').fill(d.paymentDueOn);
  await page.getByTestId('deadline-save').click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('headline-official')).toBeVisible();
}

const openSettings = async (page: Page) => {
  await page.goto(app('/compliance'));
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  return page.getByRole('dialog', { name: 'Compliance Settings' });
};

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(1_200);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

const noSideways = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(0);

test('P18: the payroll lead time in Payroll Settings gives payroll deadlines an internal target', async ({
  page,
}) => {
  await page.goto(app('/payroll'));
  await page.getByRole('button', { name: 'Payroll Settings' }).click();
  const form = page.getByTestId('settings-form');
  const lead = form.getByLabel('Payroll deadline lead time (business days)');
  await expect(lead).toHaveValue('0');
  await expect(form).toContainText('The official due date never moves.');
  await lead.fill('3');
  await shot(page, 'payroll-settings-desktop');
  await page.getByRole('button', { name: 'Save Settings' }).click();
  await expect(form).toBeHidden();

  // 2031-07-15 is a Tuesday: three business days before, over a weekend, is Thursday the 10th.
  await addDeadline(page, { name: 'Lead 941 Deposit', type: 'PAYROLL', dueOn: '2031-07-15' });
  await expect(page.getByTestId('headline-official')).toHaveText('Jul 15, 2031');
  await expect(page.getByTestId('headline-target')).toHaveText('Jul 10, 2031');
  await expect(page.getByTestId('headline-target-basis')).toHaveText(
    '3 business days before the official date, from Payroll Settings.',
  );
  await expect(page.getByTestId('detail-dates')).toContainText('Jul 15, 2031');
  await shot(page, 'deadline-payroll-target-desktop');

  // The list names both dates too.
  await page.getByRole('link', { name: 'Back to Compliance & Deadlines' }).click();
  await page.getByRole('tab', { name: 'All Deadlines' }).click();
  await expect(page).toHaveURL(/tab=all/);
  await page.getByTestId('filters').getByLabel('Search').fill('Lead 941');
  const row = page.getByTestId('deadline-table').locator('tbody tr').first();
  await expect(row).toContainText('Lead 941 Deposit');
  await expect(row.getByTestId('row-official')).toHaveText('Official due date: Jul 15, 2031');
  await expect(row.getByTestId('row-target')).toHaveText('Internal target: Jul 10, 2031');
  await shot(page, 'list-targets-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await noSideways(page);
  await shot(page, 'list-targets-390');
});

test('D05: a tax payment is planned from its own date, and an extension never moves it', async ({
  page,
}) => {
  await leadTimes(page, { taxPaymentDays: 2, taxPaymentCutoff: '15:00' });
  await addDeadline(page, {
    name: 'Lead Partnership Return',
    type: 'TAX_FILING',
    dueOn: '2031-07-15',
    paymentDueOn: '2031-07-15',
  });
  const head = page.getByTestId('deadline-headline');
  await expect(head.getByTestId('headline-target')).toHaveText('Same as the official due date');
  await expect(head.getByTestId('headline-payment-official')).toContainText('Jul 15, 2031');
  await expect(head.getByTestId('headline-payment-target')).toContainText(
    'Jul 11, 2031 by 3:00 PM',
  );
  await expect(head.getByTestId('headline-payment-target')).toContainText(
    '2 business days before the official date, from Tax Payment Settings.',
  );

  await page.getByRole('button', { name: 'File Extension' }).click();
  const dialog = page.getByRole('dialog', { name: 'File an Extension' });
  await dialog.getByLabel('Extended filing due date').fill('2032-01-15');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(head.getByTestId('headline-official')).toHaveText('Jan 15, 2032');
  await expect(head.getByTestId('headline-payment-official')).toContainText('Jul 15, 2031');
  await expect(head.getByTestId('headline-payment-target')).toContainText('Jul 11, 2031');
  // Side by side on a desktop screen: the same row, the official date first.
  const official = await head.getByTestId('headline-payment-official').boundingBox();
  const target = await head.getByTestId('headline-payment-target').boundingBox();
  expect(official!.y).toBe(target!.y);
  expect(official!.x).toBeLessThan(target!.x);
  await shot(page, 'deadline-payment-target-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await noSideways(page);
  await shot(page, 'deadline-payment-target-390');
});

test('D05: an estimated tax deadline is itself the payment', async ({ page }) => {
  await leadTimes(page, { taxPaymentDays: 1, taxPaymentCutoff: null });
  // Saturday 2031-03-15 is officially due Monday the 17th; one business day before is Friday.
  await addDeadline(page, { name: 'Lead Estimate', type: 'ESTIMATED_TAX', dueOn: '2031-03-15' });
  await expect(page.getByTestId('headline-official')).toHaveText('Mar 17, 2031');
  await expect(page.getByTestId('headline-target')).toHaveText('Mar 14, 2031');
  await expect(page.getByTestId('headline-target-basis')).toHaveText(
    '1 business day before the official date, from Tax Payment Settings.',
  );
  await expect(page.getByTestId('headline-payment-target')).toHaveCount(0);
});

test('P18: Tax Payment Settings saves only what changed, refuses a bad value and can be cleared', async ({
  page,
}) => {
  const sent = await mockPolicies(page);
  const dialog = await openSettings(page);
  const lead = dialog.getByLabel('Tax payment lead time (business days)');
  const save = dialog.getByRole('button', { name: 'Save Settings' });
  await expect(lead).toHaveValue('');
  await lead.fill('31');
  await expect(dialog.getByText('Use a whole number from 0 to 30')).toBeVisible();
  await expect(save).toBeDisabled();
  await lead.fill('3');
  await dialog.getByLabel('Tax payment cut-off time').fill('15:00');
  await shot(page, 'compliance-settings-desktop');
  await save.click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  expect(sent).toEqual([
    { path: 'set', key: LEAD, value: 3, version: null },
    { path: 'set', key: CUTOFF, value: '15:00', version: null },
  ]);

  // Opened again it shows what was saved; an emptied field goes back to not set.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(lead).toHaveValue('3');
  await expect(dialog.getByLabel('Tax payment cut-off time')).toHaveValue('15:00');
  await dialog.getByLabel('Tax payment cut-off time').fill('');
  await save.click();
  await expect(dialog).toBeHidden();
  expect(sent.slice(2)).toEqual([{ path: 'reset', key: CUTOFF, version: 1 }]);
});

test('P18: a setting someone else saved first is shown, not overwritten', async ({ page }) => {
  const sent = await mockPolicies(page, LEAD);
  const dialog = await openSettings(page);
  const lead = dialog.getByLabel('Tax payment lead time (business days)');
  await lead.fill('3');
  await dialog.getByRole('button', { name: 'Save Settings' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Someone else saved');
  await expect(lead).toHaveValue('9');
  expect(sent).toEqual([]);
  await lead.fill('4');
  await dialog.getByRole('button', { name: 'Save Settings' }).click();
  await expect(dialog).toBeHidden();
  expect(sent).toEqual([{ path: 'set', key: LEAD, value: 4, version: 1 }]);
});

test('D03: the audit history period, its source, and that nothing is deleted', async ({ page }) => {
  const sent = await mockPolicies(page);
  const dialog = await openSettings(page);
  await expect(dialog.getByTestId('audit-history-in-force')).toHaveText(
    'In force now: 7 years, Firmivra default.',
  );
  await expect(dialog.getByTestId('audit-history-note')).toContainText(
    'Nothing is deleted today, whatever you choose',
  );
  const period = dialog.getByLabel('How long your firm keeps its audit history');
  await expect(period.locator('option')).toHaveCount(11);
  await period.selectOption({ label: '3 years' });
  await dialog.getByRole('button', { name: 'Save Settings' }).click();
  await expect(dialog).toBeHidden();
  expect(sent).toEqual([{ path: 'set', key: HISTORY, value: 1095, version: null }]);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(dialog.getByTestId('audit-history-in-force')).toHaveText(
    'In force now: 3 years, set by your firm (Fake Owner).',
  );
  await dialog.getByTestId('audit-history-settings').scrollIntoViewIfNeeded();
  await shot(page, 'audit-history-desktop');
  await period.selectOption({ label: 'Firmivra default (7 years)' });
  await dialog.getByRole('button', { name: 'Save Settings' }).click();
  await expect(dialog).toBeHidden();
  expect(sent.at(-1)).toEqual({ path: 'reset', key: HISTORY, version: 1 });
});

test('D03: the Audit Log names the period the firm set', async ({ page }) => {
  await page.addInitScript(() =>
    sessionStorage.setItem('firmivra-mock:audit-retention-days', '1095'),
  );
  await page.goto(app('/audit-log'));
  await expect(page.getByTestId('audit-retention')).toHaveText(
    'Your firm set its audit history period to 3 years. Nothing is deleted today, so older entries stay, and the app cannot change or remove one.',
  );
  await expect(page.getByTestId('audit-retention-older')).toHaveText(
    'To read older entries, choose Custom date range: any dates, up to 366 days at a time.',
  );
  await shot(page, 'audit-log-firm-period-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await noSideways(page);
  await shot(page, 'audit-log-firm-period-390');
});

test('at 390px: the settings and the target fit without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockPolicies(page);
  await leadTimes(page, { payrollDays: 5 });
  const dialog = await openSettings(page);
  await dialog.getByTestId('tax-payment-settings').scrollIntoViewIfNeeded();
  await noSideways(page);
  await shot(page, 'compliance-settings-390');
  await dialog.getByTestId('audit-history-note').scrollIntoViewIfNeeded();
  await shot(page, 'audit-history-390');
  await addDeadline(page, { name: 'Lead Small', type: 'PAYROLL', dueOn: '2031-07-15' });
  await expect(page.getByTestId('headline-target')).toHaveText('Jul 8, 2031');
  await noSideways(page);
  await shot(page, 'deadline-payroll-target-390');
  await page.goto(app('/payroll'));
  await page.getByRole('button', { name: 'Payroll Settings' }).click();
  const lead = page.getByLabel('Payroll deadline lead time (business days)');
  await expect(lead).toHaveValue('5');
  await lead.scrollIntoViewIfNeeded();
  await noSideways(page);
  await shot(page, 'payroll-settings-390');
});

test('R09: the KPI, the status filter, the chips and the calendar say Past Due', async ({
  page,
}) => {
  await page.goto(app('/compliance'));
  await expect(page.getByTestId('kpi-overdue')).toContainText('Past Due');
  await expect(page.getByTestId('card-calendar').getByText('Past Due')).toBeVisible();
  await expect(page.getByRole('main').getByText(/overdue/i)).toHaveCount(0);
  await page.getByTestId('kpi-overdue').click();
  await expect(page.getByTestId('deadline-table').getByText('Past Due').first()).toBeVisible();
  await expect(page.getByRole('main').getByText(/overdue/i)).toHaveCount(0);
  await shot(page, 'past-due-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await noSideways(page);
  await shot(page, 'past-due-390');
});

// Saturday 2031-03-15 is officially due Monday the 17th: past due only from Tuesday.
for (const { on, day, days, status } of [
  { on: 'Sunday', day: '2031-03-16', days: '1', status: 'Due Soon' },
  { on: 'Tuesday', day: '2031-03-18', days: '-1', status: 'Past Due' },
]) {
  test(`D05: on ${on} a Saturday deadline moved to Monday reads ${status}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${day}T17:00:00Z`));
    await addDeadline(page, { name: 'Weekend Filing', type: 'TAX_FILING', dueOn: '2031-03-15' });
    await expect(page.getByTestId('headline-official')).toHaveText('Mar 17, 2031');
    await expect(
      page.getByTestId('detail-dates').getByText('Days until due').locator('xpath=..'),
    ).toHaveText(`Days until due${days}`);
    await expect(page.getByRole('main').getByText(status, { exact: true }).first()).toBeVisible();
    await expect(
      page
        .getByRole('main')
        .getByText(status === 'Past Due' ? 'Due Soon' : 'Past Due', { exact: true }),
    ).toHaveCount(0);
  });
}
