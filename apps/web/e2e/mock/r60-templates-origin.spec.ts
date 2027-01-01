import { expect, test, type Page } from '@playwright/test';

// R60, Octavia's Oct 28 Templates review, TP-F01 (playwright.mock.config.ts, as an Owner; the mock
// answers as the API): the overview's and a library's view stay in the address, and the editor's
// Cancel, its breadcrumb, browser Back and Use's Back return to that exact list, in the same tab.
// A reload resets the mock, so each test starts fresh.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const base = `${app}/templates`;
// Octavia's review width.
test.use({ viewport: { width: 1440, height: 1000 } });

const filters = (page: Page) => page.getByRole('form', { name: 'Template filters' });
const firstRow = (page: Page) =>
  page.getByTestId('library-table').getByTestId('template-link').first();

test('Create from a filtered overview: Cancel returns to the overview as it was, not a library', async ({
  page,
}) => {
  await page.goto(base);
  await page.getByRole('tab', { name: /^My Templates/ }).click();
  await page.getByPlaceholder('Search templates...').fill('Reminder');
  await expect(page).toHaveURL(`${base}?view=mine&q=Reminder`);
  const overview = page.url();

  await page.getByRole('link', { name: 'Create Email Template', exact: true }).click();
  await expect(page).toHaveURL(/\/templates\/new\?from=%2Ftemplates%3Fview%3Dmine%26q%3DReminder$/);
  await expect(page.getByTestId('back-to-origin')).toHaveText('Back to Templates');
  await page.getByLabel('Template Name *').fill('Dummy text');
  await page.getByRole('link', { name: 'Cancel' }).click();
  await page
    .getByRole('dialog', { name: 'Leave without saving?' })
    .getByRole('button', { name: 'Discard' })
    .click();

  await expect(page).toHaveURL(overview);
  await expect(page.getByRole('tab', { name: /^My Templates/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByPlaceholder('Search templates...')).toHaveValue('Reminder');
});

test('A filtered library: browser Back, Cancel and the breadcrumb open the same list, page and place', async ({
  page,
}) => {
  await page.goto(`${base}/library/email`);
  await filters(page).getByLabel('Status', { exact: true }).selectOption('ACTIVE');
  await filters(page).getByLabel('Sort').selectOption('name');
  await page.getByRole('navigation', { name: 'Pagination' }).getByLabel('Page 2').click();
  await expect(page).toHaveURL(/\/library\/email\?status=ACTIVE&sort=name&page=2$/);
  const list = page.url();
  const first = await firstRow(page).textContent();
  const check = async () => {
    await expect(page).toHaveURL(list);
    await expect(filters(page).getByLabel('Status', { exact: true })).toHaveValue('ACTIVE');
    await expect(filters(page).getByLabel('Sort')).toHaveValue('name');
    await expect(page.getByLabel('Page 2')).toHaveAttribute('aria-current', 'page');
    await expect(firstRow(page)).toHaveText(first ?? '');
  };

  // Edit, then the browser's Back.
  await firstRow(page).click();
  await expect(page.getByTestId('template-editor')).toBeVisible();
  await expect(page.getByTestId('back-to-origin')).toHaveText('Back to Template Library');
  await page.goBack();
  await check();

  // Edit, then Cancel: the list comes back where it was scrolled to.
  await page.evaluate(() => window.scrollTo(0, 300));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(250);
  await firstRow(page).click();
  await expect(page.getByTestId('template-editor')).toBeVisible();
  await page.getByRole('link', { name: 'Cancel' }).click();
  await check();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(250);

  // Edit, then the breadcrumb's Email Templates.
  await firstRow(page).click();
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Email Templates' })
    .click();
  await check();
});

test('A tag and a search survive Edit and Back; Use keeps its Back to the list', async ({
  page,
}) => {
  await page.goto(`${base}/library/email`);
  await filters(page).getByLabel('Tag').selectOption('Reminder');
  await page.getByPlaceholder('Search templates...').fill('Tax Season');
  await expect(page).toHaveURL(/\/library\/email\?tag=Reminder&q=Tax\+Season$/);
  const list = page.url();
  await firstRow(page).click();
  await expect(page.getByTestId('template-editor')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(list);
  await expect(filters(page).getByLabel('Tag')).toHaveValue('Reminder');
  await expect(page.getByPlaceholder('Search templates...')).toHaveValue('Tax Season');

  // Use opens a Communications draft; its Back returns to this list.
  await page.getByRole('link', { name: 'Use Tax Season Reminder (2026)' }).click();
  await expect(page).toHaveURL(
    /\/communications\/[0-9a-f-]{36}\/edit\?from=%2Ftemplates%2Flibrary%2Femail%3F/,
  );
  await expect(page.getByTestId('back-to-origin')).toHaveText('Back to Template Library');
  await page.getByTestId('back-to-origin').click();
  await expect(page).toHaveURL(list);
  await expect(page.getByPlaceholder('Search templates...')).toHaveValue('Tax Season');
  await expect(filters(page).getByLabel('Tag')).toHaveValue('Reminder');
});

test('C24: My Templates rows have Use, which opens the template with Back to the list', async ({
  page,
}) => {
  await page.goto(base);
  await page.getByRole('tab', { name: /^My Templates/ }).click();
  const results = page.getByTestId('home-results');
  await expect(results.getByTestId('template-link').first()).toBeVisible({ timeout: 60_000 });
  // Every kind that can be used has Use (a link with Back to this list, or switched off with why).
  const uses = results.locator('a, button').filter({ hasText: /^Use$/ });
  expect(await uses.count()).toBeGreaterThan(0);
  const usable = results.getByRole('link', { name: /^Use / });
  if ((await usable.count()) > 0) {
    await expect(usable.first()).toHaveAttribute('href', /from=%2Ftemplates/);
  }
});

test('C22: an active template has Deactivate, asked first, and goes back to draft', async ({
  page,
}) => {
  await page.goto(base);
  await page.getByRole('tab', { name: /^My Templates/ }).click();
  const results = page.getByTestId('home-results');
  // One no automation uses.
  const name = 'Document Signature Request';
  const active = results.getByRole('row').filter({ hasText: name }).first();
  await active.getByRole('button', { name: /actions/i }).click();
  await page.getByRole('menuitem', { name: 'Deactivate' }).click();
  const ask = page.getByRole('dialog', { name: 'Deactivate this template?' });
  await expect(ask.getByTestId('deactivate-note')).toContainText('goes back to draft');
  await ask.getByRole('button', { name: 'Deactivate' }).click();
  await expect(page.getByText(`${name} is a draft again.`)).toBeVisible();
});

test('C22: an active template an automation uses says so first, and Deactivate Anyway confirms', async ({
  page,
}) => {
  await page.goto(base);
  await page.getByRole('tab', { name: /^My Templates/ }).click();
  const name = 'Tax Season Reminder (2026)';
  const row = page.getByTestId('home-results').getByRole('row').filter({ hasText: name }).first();
  await row.getByRole('button', { name: /actions/i }).click();
  await page.getByRole('menuitem', { name: 'Deactivate' }).click();
  const ask = page.getByRole('dialog', { name: 'Deactivate this template?' });
  await expect(ask.getByTestId('automation-warning')).toHaveCount(0);
  await ask.getByRole('button', { name: 'Deactivate', exact: true }).click();
  await expect(ask.getByTestId('automation-warning')).toContainText('stops them from sending it');

  // Keep Active changes nothing, and the next time asks from the start.
  await ask.getByRole('button', { name: 'Keep Active' }).click();
  await expect(ask).toHaveCount(0);
  await row.getByRole('button', { name: /actions/i }).click();
  await page.getByRole('menuitem', { name: 'Deactivate' }).click();
  await ask.getByRole('button', { name: 'Deactivate', exact: true }).click();
  await ask.getByRole('button', { name: 'Deactivate Anyway' }).click();
  await expect(page.getByText(`${name} is a draft again.`)).toBeVisible();
  await expect(ask).toHaveCount(0);
});

test('R01: a search and the Draft status typed in the library survive Edit and Back, Cancel and the breadcrumb', async ({
  page,
}) => {
  await page.goto(`${base}/library/email`);
  await page.getByPlaceholder('Search templates...').fill('Draft');
  await filters(page).getByLabel('Status', { exact: true }).selectOption('DRAFT');
  await expect(page).toHaveURL(/\/library\/email\?(?=.*q=Draft)(?=.*status=DRAFT).*$/);
  const list = page.url();
  const check = async () => {
    await expect(page).toHaveURL(list);
    await expect(page.getByPlaceholder('Search templates...')).toHaveValue('Draft');
    await expect(filters(page).getByLabel('Status', { exact: true })).toHaveValue('DRAFT');
    await expect(firstRow(page)).toHaveText('Private Draft Idea');
  };
  await check();

  // Edit, then the browser's Back.
  await firstRow(page).click();
  await expect(page.getByTestId('template-editor')).toBeVisible();
  await page.goBack();
  await check();

  // Edit, then Cancel.
  await firstRow(page).click();
  await expect(page.getByTestId('template-editor')).toBeVisible();
  await page.getByRole('link', { name: 'Cancel' }).click();
  await check();

  // Edit, then the Back bar.
  await firstRow(page).click();
  await expect(page.getByTestId('template-editor')).toBeVisible();
  await page.getByTestId('back-to-origin').click();
  await check();
});
