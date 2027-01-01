// Intake guide B: the Business Development form. Mock mode. Synthetic data only.
import { expect, test } from '@playwright/test';
import { fillRest, goToStep, startForm } from './arfan-intake-helpers';

test.describe.configure({ timeout: 240_000 });

test('BD-01.1: every screen opens with its own step label, never "Almost Done!"', async ({
  page,
}) => {
  await startForm(page, 'business-development');
  const line = page.getByTestId('step-line');
  const body = page.locator('body');
  await expect(line).toHaveText('Step 1 of 4: Your Information & Services');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Intake Form');
  await expect(body).not.toContainText(/almost done/i);
  await page.screenshot({ path: 'test-results/bd-011-1440.png' });
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(line).toBeVisible();
  await page.screenshot({ path: 'test-results/bd-011-390.png' });
  await page.setViewportSize({ width: 1440, height: 1000 });

  for (const [n, label] of [
    [2, 'Business Details'],
    [3, 'Additional Information'],
    [4, 'Review & Submit'],
  ] as const) {
    await fillRest(page);
    await page.getByTestId('intake-next').click();
    await expect(line).toHaveText(`Step ${String(n)} of 4: ${label}`, { timeout: 30_000 });
    await expect(body).not.toContainText(/almost done/i);
  }
});

test("BD-01.2: the final review lists the sections in the form's order", async ({ page }) => {
  // A section the firm added at the end of step 1 (form builder) shows in its place too.
  await page.addInitScript(() =>
    sessionStorage.setItem('firmivra-mock:builder-section', 'BUSINESS_DEVELOPMENT'),
  );
  await startForm(page, 'business-development');
  await page.getByLabel('Which bank does the business use?').fill('Sample Community Bank');
  await goToStep(page, /Review/);
  const rows = page.getByTestId('intake-review').locator('details > summary');
  const titles = [
    'Personal & Business Information',
    'Authorized Requester',
    'Business Development Services',
    'Questions From Your Firm',
    'Business Details',
    'Additional Information',
    'Your Preferred Schedule (Optional)',
  ];
  await expect(rows).toHaveCount(titles.length);
  for (const [i, title] of titles.entries()) await expect(rows.nth(i)).toContainText(title);
  await expect(rows.filter({ hasText: /\d\. / })).toHaveCount(0);

  // The page's own numbers read 1, 2, 3, each once.
  const numbered = await page.getByRole('heading', { name: /^\d\. Review/ }).allInnerTexts();
  expect(numbered.map((t) => t.trim()[0])).toEqual(['1', '2', '3']);
  await page.screenshot({ path: 'test-results/bd-012-1440.png', fullPage: true });

  // On a phone they stand one under another in the same order.
  await page.setViewportSize({ width: 390, height: 900 });
  const tops: number[] = [];
  for (const row of await rows.all()) tops.push((await row.boundingBox())!.y);
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  await rows.first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bd-012-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);

  // Edit opens the step the row came from.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await rows.nth(4).getByRole('button', { name: /Edit/ }).click();
  await expect(page.getByTestId('step-line')).toHaveText('Step 2 of 4: Business Details');
});

test('BD-02.1: the tax year is its own question, with the year-end of a fiscal year', async ({
  page,
}) => {
  await startForm(page, 'business-development');
  await goToStep(page, /Business Details/);
  const taxYear = page.getByRole('group', { name: /What tax year does your business use/ });
  const yearEnd = page.getByLabel(/In which month does your fiscal year end/);
  for (const name of ['Calendar year', 'Not sure']) {
    await taxYear.getByLabel(name, { exact: true }).check();
    await expect(yearEnd).toHaveCount(0);
  }
  await taxYear.getByLabel('Fiscal year', { exact: true }).check();
  await yearEnd.selectOption({ label: 'June' });
  await taxYear.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bd-021-1440.png' });

  await goToStep(page, /Review/);
  const review = page.getByTestId('intake-review');
  await review.locator('summary', { hasText: 'Business Details' }).click();
  const answer = (label: string) => review.locator('dl > div', { hasText: label });
  await expect(answer('What tax year does your business use?')).toContainText('Fiscal year');
  await expect(answer('In which month does your fiscal year end?')).toContainText('June');
});

test('BD-02.2: the accounting method is its own question', async ({ page }) => {
  await startForm(page, 'business-development');
  await goToStep(page, /Business Details/);
  const method = page.getByRole('group', { name: /What accounting method does your business use/ });
  const other = page.getByLabel(/Please specify the accounting method/);
  for (const name of ['Cash', 'Accrual', 'Not sure']) {
    await method.getByLabel(name, { exact: true }).check();
    await expect(other).toHaveCount(0);
  }
  await method.getByLabel('Other', { exact: true }).check();
  await other.fill('Hybrid method');
  await page
    .getByRole('group', { name: /What tax year/ })
    .getByLabel('Fiscal year', { exact: true })
    .check();
  await method.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bd-022-1440.png' });
  await page.setViewportSize({ width: 390, height: 900 });
  await method.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bd-022-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
  await page.setViewportSize({ width: 1440, height: 1000 });

  await goToStep(page, /Review/);
  const review = page.getByTestId('intake-review');
  await review.locator('summary', { hasText: 'Business Details' }).click();
  const answer = (label: string) => review.locator('dl > div', { hasText: label });
  await expect(answer('What accounting method does your business use?')).toContainText('Other');
  await expect(answer('Please specify the accounting method')).toContainText('Hybrid method');
});

test("BD-02.3: the firm's saved record uses the labels of the client's review", async ({
  page,
}) => {
  await startForm(page, 'business-development');
  await goToStep(page, /Business Details/);
  const pick = (group: RegExp, name: string) =>
    page.getByRole('group', { name: group }).getByLabel(name, { exact: true }).check();
  await pick(/What tax year/, 'Calendar year');
  await pick(/What accounting method/, 'Cash');
  await pick(/Where is your business formed/, 'In a different state');
  await goToStep(page, /Review/);
  const row = page
    .getByTestId('intake-review')
    .locator('details')
    .filter({ hasText: 'Business Details' });
  await row.locator('summary').click();
  const clean = (texts: string[]) => texts.map((t) => t.trim().replace(/:$/, ''));
  const review = clean(await row.locator('dt').allInnerTexts());
  expect(review).toContain('What tax year does your business use?');
  expect(review).toContain('What accounting method does your business use?');

  const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
  await page.goto(
    `http://app.localhost:${port}/intake-forms/0199c0d0-0a00-7000-8000-000000000008/responses`,
  );
  const accounting = page.getByTestId('section-accounting');
  await expect(accounting).toContainText('Calendar year', { timeout: 60_000 });
  await expect(accounting).toContainText('Cash');
  await expect(accounting).not.toContainText('In which month does your fiscal year end?');
  // Every label of the client's review stands in the record, word for word, and in its order.
  const record: string[] = [];
  for (const key of ['overview', 'accounting', 'about', 'location', 'branding', 'additional'])
    record.push(...clean(await page.getByTestId(`section-${key}`).locator('dt').allInnerTexts()));
  const always = (labels: string[]) => labels.filter((l) => !/^If yes/.test(l));
  expect(always(record)).toEqual(always(review));

  // The review step asks nothing, so it has no empty heading.
  await expect(page.getByRole('heading', { name: 'Review & Submit' })).toHaveCount(0);

  // The same section names, and the states by name, several of them too.
  await expect(page.getByTestId('section-services').getByRole('heading', { name: /./ })).toHaveText(
    'Business Development Services',
  );
  const location = page.getByTestId('section-location');
  await expect(location).toContainText('Georgia');
  await expect(location).toContainText('Alabama, Florida');
  await page.screenshot({ path: 'test-results/bd-023-record-1440.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 900 });
  await accounting.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bd-023-record-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});

test('BD-03.1: the status and the primary operating state are asked and reviewed', async ({
  page,
}) => {
  await startForm(page, 'business-development');
  await goToStep(page, /Business Details/);
  await page
    .getByRole('group', { name: /What best describes your current status/ })
    .getByLabel('I already have a registered business')
    .check();
  const state = page.getByLabel(/In which state will you primarily operate your business/);
  // Neither is optional: the step does not continue without the state.
  await expect(state).toHaveValue('');
  await page.getByTestId('intake-next').click();
  await expect(page.getByTestId('step-line')).toHaveText(/Business Details/);
  await state.selectOption({ label: 'Georgia' });
  await goToStep(page, /Review/);
  const review = page.getByTestId('intake-review');
  await review.locator('summary', { hasText: 'Business Details' }).click();
  const answer = (label: string) => review.locator('dl > div', { hasText: label });
  await expect(answer('What best describes your current status?')).toContainText(
    'I already have a registered business',
  );
  await expect(answer('In which state will you primarily operate')).toContainText('Georgia');
});

test('BD-03.2: the formation state, and who is authorized to request the service', async ({
  page,
}) => {
  await startForm(page, 'business-development');
  const who = page.getByRole('group', { name: /Who is authorized to request these services/ });
  const name = page.getByLabel(/Authorized Person Name/);
  await who.getByLabel('I am, as the person named above').check();
  await expect(name).toHaveCount(0);
  await expect(page.getByLabel('Your Title or Role')).toBeVisible();
  await who.getByLabel('Someone else').check();
  await expect(page.getByLabel('Your Title or Role')).toHaveCount(0);
  await name.fill('Riley Example');
  await page.getByLabel(/Authorized Person Email/).fill('riley@example.test');
  await who.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bd-032-requester-1440.png' });
  await goToStep(page, /Business Details/);

  const place = page.getByRole('group', { name: /Where is your business formed or registered/ });
  const status = page.getByRole('group', { name: /What best describes your current status/ });
  const notYet = place.getByLabel('It is not formed or registered yet');
  await status.getByLabel('I am starting a new business').check();
  await notYet.check();
  await expect(page.getByLabel(/plan to form or register it/)).toBeVisible();
  // A registered business is not offered "not yet", and a choice made before is taken back.
  await status.getByLabel('I already have a registered business').check();
  await expect(notYet).toHaveCount(0);
  await expect(page.getByLabel(/plan to form or register it/)).toHaveCount(0);
  await place.getByLabel('In a different state').check();
  await page
    .getByLabel(/In which state is it formed or registered/)
    .selectOption({ label: 'Delaware' });
  await page
    .getByLabel(/In which state will you primarily operate your business/)
    .selectOption({ label: 'Georgia' });
  await place.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bd-032-1440.png' });
  await page.setViewportSize({ width: 390, height: 900 });
  await place.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bd-032-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
  await page.setViewportSize({ width: 1440, height: 1000 });

  await goToStep(page, /Review/);
  const review = page.getByTestId('intake-review');
  await review.locator('summary', { hasText: 'Authorized Requester' }).click();
  await review.locator('summary', { hasText: 'Business Details' }).click();
  const answer = (label: string) => review.locator('dl > div', { hasText: label });
  await expect(answer('Authorized Person Name')).toContainText('Riley Example');
  await expect(answer('In which state will you primarily operate')).toContainText('Georgia');
  await expect(answer('In which state is it formed or registered?')).toContainText('Delaware');
});

test('BD-03.3: a business not set up yet is sent with no name and no identifier', async ({
  page,
}) => {
  await startForm(page, 'business-development');
  const next = page.getByTestId('intake-next');
  const line = page.getByTestId('step-line');
  await expect(page.getByRole('textbox', { name: /EIN|Tax ID|Social Security/ })).toHaveCount(0);
  const businessName = page.getByLabel('Business Name (if applicable)');
  await fillRest(page);
  await businessName.fill('');
  await next.click();
  await expect(line).toHaveText(/Business Details/, { timeout: 30_000 });

  await page.getByLabel('I am starting a new business').check();
  await page.getByLabel('It is not formed or registered yet').check();
  await page
    .getByRole('group', { name: /already have a business name in mind/ })
    .getByLabel('Yes', { exact: true })
    .check();
  await fillRest(page);
  const proposed = page.getByLabel(/please provide the business name below/);
  await proposed.fill('');
  await expect(page.getByText('It does not need to be final.')).toBeVisible();
  await proposed.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bd-033-1440.png' });
  await next.click();
  await expect(line).toHaveText(/Additional Information/, { timeout: 30_000 });
  await goToStep(page, /Review/);

  await expect(page.getByLabel('I have read the agreement *')).toBeVisible({ timeout: 30_000 });
  for (const box of await page.getByRole('checkbox', { name: /\*$/ }).all()) await box.check();
  await page.getByLabel('Full Name *', { exact: true }).fill('Avery Example');
  await page.getByLabel('Signature (type your full name) *').fill('Avery Example');
  await next.click();
  await expect(page).toHaveURL(/\/begin\/done\?form=business-development/, { timeout: 30_000 });
});
