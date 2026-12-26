// Intake guide B, PS rows: the Payroll form. Mock mode. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const origin = `http://portal.localhost:${port}`;

async function start(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/payroll`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();
  await expect(page.getByTestId('step-line')).toHaveText(/^Step 1 of 3/, { timeout: 60_000 });
}

/** Answers every empty shown field of the step with made-up values, leaving the choices made. */
async function fillRest(page: Page) {
  const root = page.getByTestId('intake-page').locator('form');
  for (let round = 0; round < 3; round += 1) {
    for (const input of await root.locator('input:visible').all()) {
      const type = (await input.getAttribute('type')) ?? 'text';
      if (['radio', 'checkbox', 'file'].includes(type) || (await input.inputValue())) continue;
      const kind = (await input.getAttribute('data-type')) ?? type;
      const values: Record<string, string> = {
        date: '2026-06-01',
        email: 'owner@example.test',
        tel: '4045550123',
        password: '123456789',
        url: 'example.test',
        zip: '30303',
        number: '3',
      };
      const numeric = (await input.getAttribute('inputmode')) === 'numeric';
      await input.fill(values[kind] ?? values[type] ?? (numeric ? '3' : 'Synthetic answer'));
    }
    for (const area of await root.locator('textarea:visible').all()) {
      if (!(await area.inputValue())) await area.fill('Synthetic details.');
    }
    for (const select of await root.locator('select:visible').all()) {
      const first = (await select.locator('option').first().textContent()) ?? '';
      if (/Add another/.test(first)) continue;
      if (!(await select.inputValue())) await select.selectOption({ index: 1 });
    }
    for (const set of await root.locator('fieldset:visible').all()) {
      const choices = set.locator('input[type=radio], input[type=checkbox]');
      if ((await choices.count()) === 0 || (await set.locator('input:checked').count()) > 0)
        continue;
      await choices.first().check();
    }
  }
}

/** Fills the step and goes on to the numbered one. */
async function next(page: Page, step: number) {
  await fillRest(page);
  await page.getByTestId('intake-next').click();
  await expect(page.getByTestId('step-line')).toHaveText(new RegExp(`^Step ${String(step)} of 3`), {
    timeout: 30_000,
  });
}

test('PS-01.1: Step 2 keeps its fields, and the schedule reaches the review', async ({ page }) => {
  await start(page);
  await next(page, 2);

  for (const name of [
    'Employee Information',
    'Payroll Schedule & Timing',
    'Current Payroll Setup',
    'Payment & Tax Information',
    'Employee Pay & Deductions',
    'Additional Payroll Information',
    'Payroll Documents & Employee Information',
  ]) {
    await expect(page.getByRole('heading', { name }).first()).toBeVisible();
  }
  await page
    .getByLabel('Payroll frequency *')
    .selectOption({ label: 'Every two weeks (bi-weekly)' });
  await page.getByLabel('Preferred pay day *').selectOption({ label: 'Friday' });
  await page.screenshot({ path: 'test-results/ps-01-step2-1440.png', fullPage: true });
  await next(page, 3);

  const row = page
    .getByTestId('intake-review')
    .locator('details')
    .filter({
      has: page.getByRole('button', { name: 'Edit Payroll Details' }),
    });
  await row.locator('summary').click({ position: { x: 20, y: 15 } });
  await expect(row).toContainText('Payroll frequency:Every two weeks (bi-weekly)');
  await expect(row).toContainText('Preferred pay day:Friday');

  // Back on Step 2 the answers are still there.
  await row.getByRole('button', { name: 'Edit Payroll Details' }).click();
  await expect(page.getByLabel('Payroll frequency *')).toHaveValue('BIWEEKLY');
  await expect(page.getByLabel('Preferred pay day *')).toHaveValue('FRI');
});

test('PS-01.2: the frequency and the pay day are asked once and reviewed once', async ({
  page,
}) => {
  const frequency = page.getByLabel(/frequency|how often.*pa(y|id)/i);
  const payDay = page.getByLabel(/pay ?day/i);
  await start(page);
  await expect(frequency).toHaveCount(0);
  await expect(payDay).toHaveCount(0);

  await next(page, 2);
  await expect(frequency).toHaveCount(1);
  await expect(payDay).toHaveCount(1);

  await next(page, 3);
  await expect(frequency).toHaveCount(0);
  await expect(payDay).toHaveCount(0);
  const review = page.getByTestId('intake-review');
  await expect(review.locator('dt', { hasText: 'Payroll frequency' })).toHaveCount(1);
  await expect(review.locator('dt', { hasText: 'Preferred pay day' })).toHaveCount(1);
});

test('PS-02.1: the work locations by state, remote and multi-state work', async ({ page }) => {
  await start(page);
  await next(page, 2);
  await expect(page.getByRole('heading', { name: 'Employee Work Locations' })).toBeVisible();

  // A row per state chosen, titled by the state, never typed again.
  const states = page.locator('select[data-field="workStates"]');
  await states.selectOption('GA');
  await states.selectOption('AL');
  const rows = page.locator('[data-group="workLocations"]');
  await expect(rows).toHaveAttribute('data-rows', '2');
  const georgia = page.getByTestId('workLocations-1');
  const alabama = page.getByTestId('workLocations-2');
  await expect(georgia).toContainText('Georgia');
  await expect(alabama).toContainText('Alabama');
  await georgia.getByLabel('At a business location or job site').check();
  await georgia.getByLabel('Remotely (from home)').check();
  await georgia.getByLabel(/Cities or counties/).fill('Atlanta, Gwinnett County');

  // The details open only for "Yes".
  const several = page.getByRole('group', { name: /more than one state/ });
  const details = page.getByLabel(/which states do they work in, and how often/);
  await several.getByLabel('No', { exact: true }).check();
  await expect(details).toHaveCount(0);
  await several.getByLabel('Yes', { exact: true }).check();
  await details.fill('One employee: Georgia three days, Alabama two days.');

  // Alabama's row still needs how people work there: Continue names it and stays on Step 2.
  await page.getByTestId('intake-next').click();
  await expect(page.getByTestId('step-line')).toHaveText(/^Step 2 of 3/);
  await alabama.getByLabel('Remotely (from home)').check();
  await rows.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/ps-02-locations-1440.png' });
  await page.setViewportSize({ width: 390, height: 900 });
  await rows.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/ps-02-locations-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await next(page, 3);

  const row = page
    .getByTestId('intake-review')
    .locator('details')
    .filter({
      has: page.getByRole('button', { name: 'Edit Employee Work Locations' }),
    });
  await expect(row).toHaveCount(1);
  await row.locator('summary').click({ position: { x: 20, y: 15 } });
  await expect(row).toContainText('Georgia, Alabama');
  await expect(row).toContainText('Atlanta, Gwinnett County');
  await expect(row).toContainText('Remotely (from home)');
  await expect(row).toContainText('One employee: Georgia three days, Alabama two days.');
  await page.screenshot({ path: 'test-results/ps-02-review-1440.png' });
});

test('PS-02.2: the work locations stay separate from the business address', async ({ page }) => {
  await start(page);
  const businessState = page.locator('select[data-field="state"]');
  await businessState.selectOption('GA');
  await next(page, 2);
  await expect(page.getByText(/not your business mailing address/)).toBeVisible();

  // Georgia, the business address, is not filled in as a work location.
  const rows = page.locator('[data-group="workLocations"]');
  await expect(rows).toHaveAttribute('data-rows', '0');
  await page.locator('select[data-field="workStates"]').selectOption('TX');
  await expect(rows).toHaveAttribute('data-rows', '1');
  await expect(page.getByTestId('workLocations-1')).toContainText('Texas');
  await next(page, 3);

  // The review lists each under its own row.
  const review = page.getByTestId('intake-review');
  const rowOf = (title: string) =>
    review.locator('details').filter({
      has: page.getByRole('button', { name: `Edit ${title}`, exact: true }),
    });
  const business = rowOf('Business Details');
  await expect(business).toContainText('Georgia');
  await expect(business).not.toContainText('Texas');
  const work = rowOf('Employee Work Locations');
  await expect(work).toContainText('Texas');
  await expect(work).not.toContainText('Georgia');

  // Changing the business address leaves the work location as it was.
  await business.getByRole('button', { name: 'Edit Business Details' }).click();
  await businessState.selectOption('FL');
  await next(page, 2);
  await expect(rows).toHaveAttribute('data-rows', '1');
  await expect(page.getByTestId('workLocations-1')).toContainText('Texas');
});

/** A review row, by its Edit button. */
const reviewRow = (page: Page, title: string) =>
  page
    .getByTestId('intake-review')
    .locator('details')
    .filter({ has: page.getByRole('button', { name: `Edit ${title}`, exact: true }) });

test('PS-02.3: the first pay date and who is authorized to approve payroll', async ({ page }) => {
  await start(page);
  await next(page, 2);
  // Two dates, each its own question.
  await page.getByLabel('Desired start date for payroll services *').fill('2026-11-01');
  await page.getByLabel(/^First actual pay date/).fill('2026-11-13');
  await expect(page.getByText(/will first be paid through our payroll service/)).toBeVisible();

  // The approver's details show only when it is not the primary contact.
  const who = page.getByRole('group', { name: /authorized to approve payroll/ });
  const name = page.getByLabel('Approver Name *');
  await who.getByLabel('The primary contact listed in Business Details').check();
  await expect(name).toHaveCount(0);
  await who.getByLabel('Someone else').check();
  await expect(name).toBeVisible();

  // Continue needs the name and email.
  await page.getByTestId('intake-next').click();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByTestId('step-line')).toHaveText(/^Step 2 of 3/);
  await name.fill('Riley Example');
  await page.getByLabel('Approver Title or Role').fill('Controller');
  await page.getByLabel('Approver Email *').fill('riley@example.test');
  await page.getByLabel('Approver Phone').fill('4045550199');
  await page.screenshot({ path: 'test-results/ps-023-step2-1440.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 900 });
  await who.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/ps-023-step2-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await next(page, 3);

  const details = reviewRow(page, 'Payroll Details');
  await expect(details).toContainText('Desired start date for payroll services:11/01/2026');
  await expect(details).toContainText('First actual pay date:11/13/2026');
  const approval = reviewRow(page, 'Payroll Approval');
  await expect(approval).toContainText('Someone else');
  await expect(approval).toContainText('Riley Example');
  await expect(approval).toContainText('riley@example.test');
});

test('PS-03.1: answers, documents, agreement, then confirmation and signature', async ({
  page,
}) => {
  await start(page);
  await next(page, 2);
  await page
    .getByTestId('intake-page')
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'employee-list.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%synthetic\n'),
    });
  await expect(page.getByText('employee-list.pdf').first()).toBeVisible({ timeout: 30_000 });
  await next(page, 3);

  const agreement = page.getByRole('region', { name: /^Client Intake Agreement/ });
  const signature = page.getByLabel('Signature (type your full name) *');
  await expect(agreement).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('intake-review')).toContainText('employee-list.pdf');

  // The reviewed sequence, in reading order (what a phone and a screen reader follow).
  const sequence = [
    page.getByRole('heading', { name: /Review Your Information/ }),
    page.getByRole('heading', { name: /Review Your Uploaded Documents/ }),
    page.getByRole('heading', { name: /Review Our Service Agreement/ }),
    agreement,
    page.getByLabel('I have read the agreement *').first(),
    signature,
    page.getByTestId('intake-next'),
  ];
  const inOrder = async () => {
    for (let i = 1; i < sequence.length; i += 1) {
      const before = await sequence[i - 1]!.elementHandle();
      const after = await sequence[i]!.elementHandle();
      const follows = await page.evaluate(
        ([a, b]) => Boolean(a!.compareDocumentPosition(b!) & Node.DOCUMENT_POSITION_FOLLOWING),
        [before, after],
      );
      expect(follows, `part ${String(i + 1)} follows part ${String(i)}`).toBe(true);
    }
  };
  await inOrder();
  await page.screenshot({ path: 'test-results/ps-03-review-1440.png', fullPage: true });

  // One under another on a phone, top to bottom.
  await page.setViewportSize({ width: 390, height: 900 });
  const tops: number[] = [];
  for (const part of sequence) tops.push((await part.boundingBox())!.y);
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  await page.screenshot({ path: 'test-results/ps-03-review-390.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });

  // Not sent until it is confirmed and signed.
  await page.getByTestId('intake-next').click();
  await expect(page.getByText('Please tick each required box to continue.').first()).toBeVisible();
  for (const box of await page.getByRole('checkbox', { name: /\*$/ }).all()) await box.check();
  await page.getByLabel('Full Name *').fill('Avery Example');
  await signature.fill('Avery Example');
  await page.getByTestId('intake-next').click();
  await expect(page.getByTestId('intake-next')).toHaveCount(0, { timeout: 30_000 });
  await page.screenshot({ path: 'test-results/ps-03-sent-1440.png' });
});
