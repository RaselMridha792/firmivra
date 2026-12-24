import { expect, type Page, test } from '@playwright/test';

// Clients Review 3 (#84), PR 1: R05 the Services tab names a module the client is not set up in
// yet, R10 Move opens on the document's own folder, R19 the Documents rail sits right of the
// table from 1280 px, R25 the menu's collapse button is easy to see. R06, R08 and R15 have their
// own tests (API e2e, partly-paid.test.ts, r60-clients-export). Mock mode as the Owner.
// Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/screenshots/nahid-clients-review-3-quick';
const JAMIE = '0199b6a1-0000-7000-8000-000000000001';

test.describe.configure({ timeout: 180_000 });

async function rowAction(page: Page, file: string, action: string) {
  await page.getByRole('button', { name: `Actions for ${file}` }).click();
  await page
    .getByRole('menu', { name: `Actions for ${file}` })
    .getByRole('menuitem', { name: action, exact: true })
    .click();
}

test('R05: a Bookkeeping service the client is not set up in says "Set up in Bookkeeping"', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app(`/clients/${JAMIE}/services`));
  const setUp = page.getByRole('link', { name: 'Set up in Bookkeeping' }).first();
  await expect(setUp).toBeVisible({ timeout: 60_000 });
  await expect(setUp).toHaveAttribute('title', 'This client is not set up in Bookkeeping yet');
  // Other modules keep "Open X".
  await expect(page.getByRole('link', { name: /^Open / }).first()).toBeVisible();
  await page.mouse.move(5, 5);
  await page.screenshot({ path: `${shots}/r05-services.png` });
});

test('R10: Move opens on the folder the document is in, and waits for a change', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(app('/documents'));
  await expect(page.getByTestId('documents-screen')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('filter-client').selectOption({ label: 'Jamie Sample' });
  const file = 'Engagement_Letter_2025.pdf';

  await rowAction(page, file, 'Move');
  const move = page.getByRole('dialog', { name: 'Move Document' });
  const folder = move.getByLabel('Folder');
  await expect(folder).toBeEnabled();
  await expect(folder.locator('option:checked')).toHaveText('No folder');
  await expect(move.getByRole('button', { name: 'Move' })).toBeDisabled();
  await folder.selectOption({ label: '\u2003Tax Returns' });
  await move.getByRole('button', { name: 'Move' }).click();
  await expect(page.getByTestId('document-action-done')).toHaveText('Moved to Tax Returns.');

  // Opened again: it starts on Tax Returns, and Move stays off until another folder is picked.
  await rowAction(page, file, 'Move');
  await expect(folder).toBeEnabled();
  await expect(folder.locator('option:checked')).toHaveText('\u2003Tax Returns');
  await expect(move.getByRole('button', { name: 'Move' })).toBeDisabled();
  await page.screenshot({ path: `${shots}/r10-move.png` });
  await folder.selectOption({ label: 'No folder' });
  await expect(move.getByRole('button', { name: 'Move' })).toBeEnabled();
});

test('R19: at 1280 and 1440 px the Documents rail sits right of the table', async ({ page }) => {
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(app('/documents'));
    await expect(page.getByTestId('documents-screen')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('filter-client').selectOption({ label: 'Jamie Sample' });
    await expect(page.getByTestId('document-name').first()).toBeVisible();
    const table = await page.getByTestId('documents-table').boundingBox();
    const rail = await page.getByTestId('documents-rail').boundingBox();
    expect(table && rail).toBeTruthy();
    if (!table || !rail) return;
    // Side by side: the rail starts after the table ends, on the same row (not under it).
    expect(rail.x).toBeGreaterThanOrEqual(table.x + table.width);
    expect(rail.y).toBeLessThan(table.y + table.height);
    // Nothing runs off the page.
    expect(rail.x + rail.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `${shots}/r19-documents-${width}.png` });
  }
});

test('R25: the collapse button is a filled round button on the menu edge', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(app('/tasks'));
  const toggle = page.getByTestId('sidebar-toggle');
  await expect(toggle).toHaveAccessibleName('Collapse menu', { timeout: 60_000 });
  const box = await toggle.boundingBox();
  const nav = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
  expect(box && nav).toBeTruthy();
  if (!box || !nav) return;
  // 32 px round, centred on the menu's right edge.
  expect(Math.round(box.width)).toBe(32);
  expect(Math.abs(box.x + box.width / 2 - (nav.x + nav.width))).toBeLessThanOrEqual(1);
  const look = await toggle.evaluate((el) => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundColor, radius: s.borderRadius };
  });
  expect(look.bg).not.toBe('rgba(0, 0, 0, 0)');
  expect(parseFloat(look.radius)).toBeGreaterThanOrEqual(16);
  await page.screenshot({
    path: `${shots}/r25-toggle.png`,
    clip: { x: 0, y: 0, width: 400, height: 200 },
  });
  await toggle.click();
  await expect(toggle).toHaveAccessibleName('Expand menu');
  await page.screenshot({
    path: `${shots}/r25-toggle-collapsed.png`,
    clip: { x: 0, y: 0, width: 400, height: 200 },
  });
});
