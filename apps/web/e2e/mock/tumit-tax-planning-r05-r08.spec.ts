// Tax Planning Review 3, rows R05-R08 (firmivra-team #76). R05 (C22): a plan-name search opens
// the exact plan, and each client's plans are listed with year, status and version. R06 (C20):
// Clients → Services → Open Tax Planning opens the client's plan, and a bare plan address opens
// its editor instead of "Page not found". R07 (C02, C12): Consultation and Plan Discussion
// preselect the Tax Planning appointment type with the client and exact plan kept. R08 (C15): the
// plan task dialog offers the owners Central Tasks offers, and a failure says so in the dialog.
// Mock mode, as an Owner. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const base = `${app}/tax-planning`;
const year = new Date().getUTCFullYear();
const jamie = '0199b6a1-0000-7000-8000-000000000001';

/** The Clients tab's search, without a full page load (the mock keeps what the test did). */
async function searchClients(page: Page, term: string) {
  const box = page.getByTestId('tp-clients').getByLabel('Search clients or plans');
  await box.fill(term);
}

async function openClientsTab(page: Page) {
  await page
    .getByRole('tablist', { name: 'Tax planning views' })
    .getByRole('tab', { name: 'Clients', exact: true })
    .click();
  await expect(page.getByTestId('tp-clients')).toBeVisible();
}

test('R05 (C22): a plan-name search opens the exact plan, and the row lists every plan with year, status and version', async ({
  page,
}) => {
  await page.goto(`${base}/clients`);
  await searchClients(page, 'Sarah');
  // The search has run: only her row is left (a list that reloads closes an open menu).
  await expect(page.getByRole('button', { name: /^Actions for / })).toHaveCount(1);
  await expect(
    page.getByRole('link', { name: `${year} Tax Plan`, exact: true }).first(),
  ).toBeVisible();

  // A QA copy of the plan (Review 2's Duplicate Plan): now the client's newest (default) plan.
  await page.getByRole('button', { name: 'Actions for Sarah Mitchell' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate Plan' }).click();
  await page.waitForURL(/\/plans\/[0-9a-f-]+\/edit$/);
  const copyUrl = new URL(page.url()).pathname;
  await expect(page.getByLabel('Plan Name')).toHaveValue(`${year} Tax Plan (copy)`);

  // Back in the Clients tab, the exact original name must open the original, not the default.
  await page.getByTestId('plan-cancel').first().click();
  await page.waitForURL(/\/tax-planning$/);
  await openClientsTab(page);
  await searchClients(page, `${year} Tax Plan`);
  const originalLink = page.getByRole('link', { name: `${year} Tax Plan`, exact: true }).first();
  await expect(originalLink).toBeVisible();
  const originalHref = await originalLink.getAttribute('href');
  expect(originalHref).not.toBe(copyUrl);

  // The row lists both plans, each with its year, status and version.
  const all = page.getByTestId('all-plans');
  await all.locator('summary').click();
  await expect(all).toContainText(`${year} Tax Plan (copy) · ${year} · Draft · v0`);
  await expect(all).toContainText(`${year} Tax Plan · ${year} · In Progress · v1`);

  // The observed failure: the exact copy name returned the original plan's row. Selecting the
  // result must open the matching plan.
  await searchClients(page, `${year} Tax Plan (copy)`);
  await page
    .getByRole('link', { name: `${year} Tax Plan (copy)`, exact: true })
    .first()
    .click();
  await page.waitForURL(/\/plans\/[0-9a-f-]+\/edit$/);
  expect(new URL(page.url()).pathname).toBe(copyUrl);
  await expect(page.getByLabel('Plan Name')).toHaveValue(`${year} Tax Plan (copy)`);
});

test('R06 (C20): Open Tax Planning opens the client’s plan record, and a bare plan address opens its editor', async ({
  page,
}) => {
  await page.goto(`${app}/clients/${jamie}/services`);
  await page
    .getByTestId('client-services')
    .getByRole('link', { name: 'Open Tax Planning' })
    .click();
  // The link carries Back to the client (?from=), so the address ends in /edit?from=...
  await page.waitForURL(/\/tax-planning\/plans\/[0-9a-f-]+\/edit(\?|$)/, { timeout: 60_000 });
  await expect(page.getByTestId('plan-editor')).toBeVisible();

  // A task's Related To links the bare plan address: it opens the editor, never Page not found.
  const planId = /\/plans\/([0-9a-f-]+)\/edit/.exec(new URL(page.url()).pathname)?.[1];
  expect(planId).toBeTruthy();
  await page.goto(`${base}/plans/${planId}`);
  await page.waitForURL(/\/edit$/, { timeout: 60_000 });
  await expect(page.getByTestId('plan-editor')).toBeVisible();
});

test('R07 (C02, C12): Consultation and Plan Discussion preselect the Tax Planning type and keep the client and exact plan', async ({
  page,
}) => {
  // C02: Schedule a Planning Consultation. The observed failure: Related Service was filled and
  // the required Appointment Type stayed blank although a Tax Planning option exists.
  await page.goto(base);
  // The quick action carries the firm's planning service once the overview loads (C02).
  const consult = page.getByTestId('schedule-consultation');
  await expect(consult).toHaveAttribute('href', /serviceId=/);
  await consult.click();
  await page.waitForURL(/\/calendar\/new\?/);
  const type = page.getByLabel('Appointment Type *');
  const service = page.getByLabel('Related Service');
  await expect(service.locator('option:checked')).toHaveText('Tax Planning');
  await expect(type.locator('option:checked')).toHaveText('Tax Planning Consultation');

  // C12: a plan's Schedule Client Discussion keeps the chosen client and the exact plan.
  await page.goto(`${base}/clients`);
  await searchClients(page, 'Sarah');
  await page
    .getByRole('link', { name: `${year} Tax Plan`, exact: true })
    .first()
    .click();
  await page.waitForURL(/\/plans\/[0-9a-f-]+\/edit$/);
  const planId = /\/plans\/([0-9a-f-]+)\/edit/.exec(new URL(page.url()).pathname)?.[1];
  await page
    .getByRole('navigation', { name: 'Plan steps' })
    .getByRole('link', { name: 'Implementation Plan' })
    .click();
  const discussion = page.getByTestId('schedule-discussion');
  await expect(discussion).toHaveAttribute('href', /serviceId=/);
  await discussion.click();
  await page.waitForURL(/\/calendar\/new\?/);
  const open = new URL(page.url());
  expect(open.searchParams.get('taxPlanId')).toBe(planId);
  expect(open.searchParams.get('clientId')).toBeTruthy();
  await expect(service.locator('option:checked')).toHaveText('Tax Planning');
  await expect(type.locator('option:checked')).toHaveText('Tax Planning Consultation');
});

test('R08 (C15): the plan task dialog offers the owners Central Tasks offers, and a failure is said in the dialog', async ({
  page,
}) => {
  await page.goto(`${base}/clients`);
  await searchClients(page, 'Sarah');
  await page
    .getByRole('link', { name: `${year} Tax Plan`, exact: true })
    .first()
    .click();
  await page.waitForURL(/\/plans\/[0-9a-f-]+\/edit$/);
  await page
    .getByRole('navigation', { name: 'Plan steps' })
    .getByRole('link', { name: 'Implementation Plan' })
    .click();
  await page.getByTestId('add-plan-task').click();
  const dialog = page.getByRole('dialog', { name: 'Add Implementation Task' });
  await expect(dialog).toBeVisible();

  // The Owner list is Central Tasks' assignee list: active members only. The observed failure
  // offered the whole team directory, deactivated fixture members included.
  const owner = dialog.getByLabel('Owner');
  await expect(owner.locator('option')).toHaveText([
    'Unassigned',
    'Alicia Park',
    'Kevin Martin',
    'Mock User',
    'Sam Staff',
  ]);

  // A refused create says so in the dialog, instead of failing silently behind it.
  await page.evaluate(() => window.sessionStorage.setItem('fv-mock-fail', 'taskWork.create'));
  await dialog.getByLabel('Task *').fill('Fund the SEP-IRA (fake)');
  await owner.selectOption({ label: 'Kevin Martin' });
  await dialog.getByRole('button', { name: 'Add Task' }).click();
  await expect(dialog.getByTestId('plan-task-error')).toContainText('The task was not added.');
  await expect(dialog).toBeVisible();

  // Refused input names the field with the API's own message: nothing here is highlighted.
  await page.evaluate(() =>
    window.sessionStorage.setItem('fv-mock-fail', 'taskWork.create@invalid'),
  );
  await dialog.getByRole('button', { name: 'Add Task' }).click();
  await expect(dialog.getByTestId('plan-task-error')).toHaveText(
    'Task: Remove the special characters. The task was not added.',
  );
  await expect(dialog.getByLabel('Task *')).toHaveValue('Fund the SEP-IRA (fake)');

  // Fixed, the same Add Task goes through.
  await page.evaluate(() => window.sessionStorage.removeItem('fv-mock-fail'));
  await dialog.getByRole('button', { name: 'Add Task' }).click();
  await expect(page.getByText('Task added.')).toBeVisible();
  await expect(dialog).not.toBeVisible();
});
