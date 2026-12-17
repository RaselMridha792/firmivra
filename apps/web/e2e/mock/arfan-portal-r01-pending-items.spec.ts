// Client Portal Review 3 R01: View Items opens every item, All by default, with an action-status
// filter (Needs action, Overdue, Due within a day, Not due yet, Submitted, Completed, Canceled or
// expired) kept in the address. Items clear only when done: the page has no way to hide one, and
// a done one moves to its own status (the lead's Dec 13 review). Mock mode, as the mock client.
import { expect, type Page, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

const filters = (page: Page) => page.getByRole('group', { name: 'Action status' });
const countOf = async (page: Page, name: RegExp) =>
  Number((await filters(page).getByRole('button', { name }).innerText()).match(/\((\d+)\)/)?.[1]);
const rows = (page: Page) => page.getByTestId('pending-items').getByRole('listitem');

test('View Items on Home opens every pending item, All first', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/home'));
  const viewItems = page.getByTestId('home-attention').getByRole('link', { name: /View Items/ });
  await expect(viewItems).toBeVisible({ timeout: 60_000 });
  const total = Number((await viewItems.innerText()).match(/\((\d+)\)/)?.[1]);
  expect(total).toBeGreaterThan(0);
  await viewItems.click();
  await expect(page).toHaveURL(portal('/lvp/pending-items'), { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Pending Items' })).toBeVisible();
  const all = filters(page).getByRole('button', { name: /^All/ });
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  // Home counts what needs the client; All adds what is done (submitted, completed, canceled).
  await expect(filters(page).getByRole('button', { name: /^Needs action/ })).toHaveText(
    `Needs action (${total})`,
  );
  const done =
    (await countOf(page, /^Submitted/)) +
    (await countOf(page, /^Completed/)) +
    (await countOf(page, /^Canceled or expired/));
  await expect(all).toHaveText(`All (${total + done})`);
  await expect(rows(page)).toHaveCount(total + done);
  // Nothing on the page hides an item that is not done.
  await expect(
    page.getByTestId('pending-items').getByRole('button', { name: /clear|dismiss|hide/i }),
  ).toHaveCount(0);
});

test('a filter keeps its place in the address: reload and Back keep it', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/pending-items'));
  await expect(rows(page).first()).toBeVisible({ timeout: 60_000 });
  const overdue = filters(page).getByRole('button', { name: /^Overdue/ });
  const overdueCount = Number((await overdue.innerText()).match(/\((\d+)\)/)?.[1]);
  await overdue.click();
  await expect(page).toHaveURL(portal('/lvp/pending-items?status=overdue'));
  await expect(overdue).toHaveAttribute('aria-pressed', 'true');
  if (overdueCount > 0) {
    await expect(rows(page)).toHaveCount(overdueCount);
    for (const row of await rows(page).all()) await expect(row).toContainText('Overdue');
  } else {
    await expect(page.getByText('Nothing is overdue right now.')).toBeVisible();
  }
  await page.reload();
  await expect(filters(page).getByRole('button', { name: /^Overdue/ })).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 60_000 },
  );
  // Opening an item and coming Back returns to the same filtered list.
  await filters(page)
    .getByRole('button', { name: /^Not due yet/ })
    .click();
  await expect(page).toHaveURL(portal('/lvp/pending-items?status=open'));
  const first = rows(page).first().getByRole('link');
  if (await first.count()) {
    const href = await first.getAttribute('href');
    await first.click();
    await expect(page).toHaveURL(new RegExp(href!.replace(/[?]/g, '\\?')), { timeout: 60_000 });
    await page.goBack();
    await expect(page).toHaveURL(portal('/lvp/pending-items?status=open'), { timeout: 60_000 });
  }
  // All clears the filter from the address.
  await filters(page).getByRole('button', { name: /^All/ }).click();
  await expect(page).toHaveURL(portal('/lvp/pending-items'));
});

test('an unknown filter in the address shows All', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(portal('/lvp/pending-items?status=not-a-status'));
  await expect(filters(page).getByRole('button', { name: /^All/ })).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 60_000 },
  );
});

test('View Items on the Intake page opens Pending Items', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/intake'));
  const link = page.getByRole('link', { name: /View Items/ }).first();
  await expect(link).toBeVisible({ timeout: 60_000 });
  await expect(link).toHaveAttribute('href', '/lvp/pending-items');
  await link.click();
  await expect(page.getByRole('heading', { name: 'Pending Items' })).toBeVisible({
    timeout: 60_000,
  });
});

test('Pending Items has no sideways scroll at phone width', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal('/lvp/pending-items'));
  await expect(page.getByRole('heading', { name: 'Pending Items' })).toBeVisible({
    timeout: 60_000,
  });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});

test('with Appointments hidden for the client, Home and View Items load without an error', async ({
  page,
}) => {
  test.setTimeout(180_000);
  // The Client Portal module hides Appointments for this client: the mock's routes answer 403.
  await page.addInitScript(() =>
    sessionStorage.setItem('firmivra-mock:portal-more', JSON.stringify({ APPOINTMENTS: false })),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/home'));
  const attention = page.getByTestId('home-attention');
  await expect(attention).toBeVisible({ timeout: 60_000 });
  await expect(attention.getByText('Loading')).toHaveCount(0, { timeout: 60_000 });
  // Every list is in (Loading… leaves as soon as one item shows, so it can't tell).
  await expect(attention).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
  // The switch is on: Quick Links has no Schedule an Appointment.
  await expect(page.getByRole('link', { name: /^Schedule an Appointment/ })).toHaveCount(0);
  await expect(page.getByText(/couldn.t be loaded/i)).toHaveCount(0);

  await attention.getByRole('link', { name: /View Items/ }).click();
  await expect(page).toHaveURL(portal('/lvp/pending-items'), { timeout: 60_000 });
  await expect(rows(page).first()).toBeVisible({ timeout: 60_000 });
  const card = page.getByTestId('pending-items');
  await expect(card).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText(/couldn.t be loaded/i)).toHaveCount(0);
  await expect(rows(page).locator('a[href^="/lvp/appointments"]')).toHaveCount(0);
  await page.reload();
  await expect(rows(page).first()).toBeVisible({ timeout: 60_000 });
  await expect(card).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
  await expect(page.getByText(/couldn.t be loaded/i)).toHaveCount(0);
});

test('Canceled or expired lists a request the firm cancelled; View opens it, marked, on Documents', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/pending-items?status=canceled'));
  const cancelled = rows(page).locator('a[href^="/lvp/documents?request="]').first();
  await expect(cancelled).toBeVisible({ timeout: 60_000 });
  await expect(cancelled).toContainText('Canceled');
  const title = (await cancelled.locator('span span').first().innerText()).trim();
  const id = ((await cancelled.getAttribute('href')) ?? '').split('request=')[1] ?? '';
  expect(id).toMatch(/^[0-9a-f-]{36}$/);

  // Documents' Your Next Steps leaves a cancelled request out unless a link names it.
  await page.goto(portal('/lvp/documents'));
  const steps = page.getByRole('region', { name: 'Your Next Steps' });
  await expect(steps).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`li#request-${id}`)).toHaveCount(0);

  await page.goto(portal('/lvp/pending-items?status=canceled'));
  await cancelled.click();
  await expect(page).toHaveURL(portal(`/lvp/documents?request=${id}`), { timeout: 60_000 });
  const row = page.locator(`li#request-${id}`);
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(row).toHaveClass(/\bborder-action\b/);
  await expect(row).toContainText(title);
  await expect(row).toContainText('Cancelled');
  await expect(page.getByRole('dialog', { name: 'Upload Documents' })).toHaveCount(0);
  await expect(
    page.getByRole('status').filter({ hasText: "isn't in your list any more" }),
  ).toHaveCount(0);
});

test('View on a submitted request opens it on Documents, marked with its status', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/pending-items?status=submitted'));
  const sent = rows(page).locator('a[href^="/lvp/documents?request="]').first();
  await expect(sent).toBeVisible({ timeout: 60_000 });
  const id = ((await sent.getAttribute('href')) ?? '').split('request=')[1] ?? '';
  await sent.click();
  await expect(page).toHaveURL(portal(`/lvp/documents?request=${id}`), { timeout: 60_000 });
  const row = page.locator(`li#request-${id}`);
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(row).toHaveClass(/\bborder-action\b/);
  await expect(row).toContainText(/Waiting for review|You don't have it|Accepted/);
  await expect(page.getByRole('dialog', { name: 'Upload Documents' })).toHaveCount(0);
  await expect(
    page.getByRole('status').filter({ hasText: "isn't in your list any more" }),
  ).toHaveCount(0);
});
