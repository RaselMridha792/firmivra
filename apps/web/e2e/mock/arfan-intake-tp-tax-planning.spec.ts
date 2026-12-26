// Intake guide B: the Tax Planning form. Mock mode. Synthetic data only.
import { expect, test } from '@playwright/test';
import { fillRest, goToStep, startForm } from './arfan-intake-helpers';

test.describe.configure({ timeout: 240_000 });

test('TP-01.1: "Review. Sign. Submit." is on the last screen, not the first', async ({ page }) => {
  await startForm(page, 'tax-planning');
  const line = page.getByTestId('step-line');
  const words = page.getByText('Review. Sign. Submit.').filter({ visible: true });
  await expect(line).toHaveText('Step 1 of 4: Client, Business & Tax Profile');
  await expect(words).toHaveCount(0);
  await page.screenshot({ path: 'test-results/tp-011-first-1440.png' });

  for (const n of [2, 3, 4]) {
    await fillRest(page);
    await page.getByTestId('intake-next').click();
    await expect(line).toHaveText(new RegExp(`^Step ${String(n)} of 4`), { timeout: 30_000 });
    await expect(words).toHaveCount(n === 4 ? 1 : 0);
  }
  await expect(line).toHaveText('Step 4 of 4: Review & Submit');
  await page.screenshot({ path: 'test-results/tp-011-last-1440.png' });
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(words).toBeVisible();
  await words.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/tp-011-last-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});

test('TP-01.2: every screen has its own step heading and a progress that moves', async ({
  page,
}) => {
  await startForm(page, 'tax-planning');
  const titles = [
    'Client, Business & Tax Profile',
    'Income & Financial Information',
    'Planning Goals & Opportunities',
    'Review & Submit',
  ];
  const line = page.getByTestId('step-line');
  const steps = page.getByRole('list', { name: 'Intake progress' }).locator('li');
  await expect(steps).toHaveCount(titles.length);
  for (const [i, title] of titles.entries()) {
    if (i > 0) {
      await fillRest(page);
      await page.getByTestId('intake-next').click();
    }
    // The heading, the step's banner and the progress say the same step.
    await expect(line).toHaveText(`Step ${String(i + 1)} of 4: ${title}`, { timeout: 30_000 });
    await expect(page.getByRole('heading', { name: title, level: 2, exact: true })).toBeVisible();
    const current = page.locator('li[aria-current="step"]');
    await expect(current).toHaveCount(1);
    await expect(current.getByTestId('step-title')).toHaveText(title);
    await expect(steps.nth(i)).toHaveAttribute('aria-current', 'step');
  }
  // At phone width the step and the progress still show.
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(line).toBeVisible();
  await expect(steps.first()).toBeVisible();
});

test('TP-02.1: an individual-only client sees no business question or choice', async ({ page }) => {
  await startForm(page, 'tax-planning');
  const type = page.getByRole('group', { name: /Are you seeking tax planning for/ });
  const businessPanel = page.getByRole('heading', { name: 'Business Information' });
  const method = page.getByLabel(/Accounting Method/);
  const services = page.getByRole('group', { name: /Which tax planning services/ });
  const all = services.getByLabel(/Select All or Most/);
  const sCorp = services.getByLabel('S-Corporation election planning');

  // A business client answers them; choosing Individual then takes them away.
  await type.getByLabel('Business', { exact: true }).check();
  await expect(businessPanel).toBeVisible();
  await expect(method).toBeVisible();
  await all.check();
  await expect(sCorp).toBeChecked();
  await type.getByLabel('Individual (Personal)').check();
  await expect(businessPanel).toHaveCount(0);
  await expect(method).toHaveCount(0);
  await expect(sCorp).toHaveCount(0);
  await expect(services.getByLabel('Business tax planning')).toHaveCount(0);
  await expect(services.getByLabel('Individual tax planning')).toBeChecked();
  await expect(all).toBeChecked();
  await services.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/tp-021-1440.png', fullPage: true });

  await goToStep(page, /Income & Financial/);
  await expect(page.getByText('Business Financial Information')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/tp-021-step2-1440.png', fullPage: true });
  await goToStep(page, /Planning Goals/);
  await expect(page.getByLabel('Consider S-Corp election')).toHaveCount(0);
  await expect(page.getByLabel('Hiring employees or contractors')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({ path: 'test-results/tp-021-step3-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
  await page.setViewportSize({ width: 1440, height: 1000 });

  await goToStep(page, /Review/);
  const review = page.getByTestId('intake-review');
  for (const row of await review.locator('details > summary').all()) await row.click();
  await expect(review).toContainText('Individual tax planning');
  await expect(review).not.toContainText(/Business Legal Name|Accounting Method|S-Corporation/);
  await expect(review).not.toContainText('Estimated annual business revenue');
});

for (const kind of ['Business', 'Both']) {
  test(`TP-02.1: a client who chose ${kind} answers the business questions`, async ({ page }) => {
    await startForm(page, 'tax-planning');
    await page
      .getByRole('group', { name: /Are you seeking tax planning for/ })
      .getByLabel(kind, { exact: true })
      .check();
    await expect(page.getByLabel(/Business Legal Name/)).toBeVisible();
    await expect(page.getByLabel(/Accounting Method/)).toBeVisible();
    await goToStep(page, /Income & Financial/);
    await expect(page.getByLabel(/Estimated annual business revenue/)).toBeVisible();
    await goToStep(page, /Planning Goals/);
    await expect(page.getByLabel('Consider S-Corp election')).toBeVisible();
  });
}

test('TP-02.2: more than one state asks where they lived and worked, and when', async ({
  page,
}) => {
  await startForm(page, 'tax-planning');
  await goToStep(page, /Income & Financial/);
  const question = page.getByRole('group', { name: /multiple states of residence or income/ });
  const details = page.getByRole('heading', { name: /State Residence & Work Details/ });
  await question.getByLabel('No', { exact: true }).check();
  await expect(details).toHaveCount(0);
  await question.getByLabel('Yes', { exact: true }).check();
  // Yes asks which states; their details follow once one is listed.
  await expect(details).toHaveCount(0);
  const add = page.locator('select[data-field="incomeStates"]');
  await add.selectOption('GA');
  await expect(details).toBeVisible();
  await add.selectOption('AL');

  const georgia = page.getByTestId('stateDetails-1');
  const alabama = page.getByTestId('stateDetails-2');
  await expect(georgia).toContainText('Georgia');
  await expect(alabama).toContainText('Alabama');
  // Dates only when they apply.
  await expect(page.getByLabel(/Lived there from/)).toHaveCount(0);
  await georgia.getByLabel('I live or lived there').check();
  await georgia
    .getByRole('group', { name: /How long did you live there/ })
    .getByLabel('Part of the tax year')
    .check();
  await georgia.getByLabel(/Lived there from/).fill('2026-01-01');
  await georgia.getByLabel(/Lived there until/).fill('2026-06-30');
  // Unticked, everything about living there goes at once, not only after the step is saved.
  await georgia.getByLabel('I live or lived there').uncheck();
  await expect(georgia.getByRole('group', { name: /How long did you live/ })).toHaveCount(0);
  await expect(georgia.getByLabel(/Lived there (from|until)/)).toHaveCount(0);
  await georgia.getByLabel('I live or lived there').check();
  await expect(georgia.getByLabel(/Lived there from/)).toHaveValue('2026-01-01');
  await expect(georgia.getByLabel(/Worked there from/)).toHaveCount(0);
  await alabama.getByLabel(/I work or worked there/).check();
  await alabama
    .getByRole('group', { name: /How long did you work there/ })
    .getByLabel('The full tax year')
    .check();
  await expect(alabama.getByLabel(/Worked there from/)).toHaveCount(0);
  await page.screenshot({ path: 'test-results/tp-022-1440.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 900 });
  await details.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/tp-022-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
  await page.setViewportSize({ width: 1440, height: 1000 });

  await goToStep(page, /Review/);
  const review = page.getByTestId('intake-review');
  for (const row of await review.locator('details > summary').all()) await row.click();
  await expect(review).toContainText('Part of the tax year');
  await expect(review).toContainText('06/30/2026');
  await review.screenshot({ path: 'test-results/tp-022-review.png' });
});

test('TP-02.3: the multi-state question and its states are asked once', async ({ page }) => {
  await startForm(page, 'tax-planning');
  await goToStep(page, /Income & Financial/);
  const question = page.getByRole('group', { name: /multiple states/ });
  await expect(question).toHaveCount(1);
  await question.getByLabel('Yes', { exact: true }).check();
  const states = page.locator('select[data-field="incomeStates"]');
  await states.selectOption('GA');
  await states.selectOption('AL');
  // Each state's panel is titled by it, with no state to choose again and none to add there.
  const rows = page.locator('[data-group="stateDetails"]');
  await expect(rows).toHaveAttribute('data-rows', '2');
  await expect(rows.locator('select')).toHaveCount(0);
  await expect(rows.getByRole('button', { name: 'Add Another State' })).toHaveCount(0);
  // Taking a state off the list takes its panel away.
  await page
    .getByRole('button', { name: /Alabama/ })
    .first()
    .click();
  await expect(rows).toHaveAttribute('data-rows', '1');
  await expect(rows).toContainText('Georgia');
  await expect(question).toHaveCount(1);
});

test('TP-03.1: the full agreement can be read before it is confirmed and signed', async ({
  page,
}) => {
  await startForm(page, 'tax-planning');
  await goToStep(page, /Review/);
  const box = page.getByRole('region', { name: /^Client Intake Agreement/ });
  await expect(box).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Download original (PDF)' })).toBeVisible();
  const view = page.getByRole('button', { name: 'View Full Agreement' });
  const read = page.getByLabel('I have read the agreement *');
  await read.check();
  await page.screenshot({ path: 'test-results/tp-031-1440.png', fullPage: true });

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await view.click();
    const dialog = page.getByRole('dialog', { name: /^Client Intake Agreement/ });
    await expect(dialog).toBeVisible();
    // From its first words to its last, the same text as the box beside the signature.
    await expect(dialog.getByText('1. Services')).toBeVisible();
    const last = dialog.getByRole('link', { name: 'the office' });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    for (const part of await box.locator('p, td, th').allInnerTexts())
      await expect(dialog).toContainText(part);
    await page.screenshot({ path: `test-results/tp-031-full-${String(width)}.png` });
    await dialog.getByRole('button', { name: 'Close dialog' }).click();
    await expect(dialog).toBeHidden();
    await expect(view).toBeFocused();
  }

  // Reading it keeps what was ticked and sends nothing; then it is signed and sent.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(read).toBeChecked();
  await expect(page.getByTestId('step-line')).toHaveText(/^Step 4 of 4/);
  for (const tick of await page.getByRole('checkbox', { name: /\*$/ }).all()) await tick.check();
  await page.getByLabel('Full Name *', { exact: true }).fill('Avery Example');
  await page.getByLabel('Signature (type your full name) *').fill('Avery Example');
  await page.getByTestId('intake-next').click();
  await expect(page).toHaveURL(/\/begin\/done\?form=tax-planning/, { timeout: 30_000 });
});
