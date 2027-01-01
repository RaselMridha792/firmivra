// Octavia's Bookkeeping Review 3 (issue #65): D01/D02 the status chart counts the clients the
// list shows on a status tab too (On Track narrowed the list to one row while the chart still
// counted every client); long notes fold after about a paragraph with Read more / Show less; the
// portal's service card buttons have room for their labels. Mock mode, as an Owner (and client
// Jamie on the portal). Synthetic data only.
import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const portal = `http://portal.localhost:${port}`;
const GREEN = '0199c0f0-b100-7000-8000-000000000001';
/** The status chart's centre figure: "N Clients". */
const charted = async (page: import('@playwright/test').Page) =>
  Number(/(\d+)\s*Clients/.exec(await page.getByTestId('status-chart').innerText())?.[1] ?? NaN);

test('D01/D02: On Track narrows the list, the status chart and its legend together', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 1200 });
  await page.goto(`${app}/bookkeeping`);
  await expect(page.getByTestId('bk-link').first()).toBeVisible({ timeout: 60_000 });
  const everyone = await charted(page);
  expect(everyone).toBeGreaterThan(1);

  await page.getByRole('tab', { name: 'On Track' }).click();
  await expect.poll(() => charted(page)).toBeLessThan(everyone);
  const rows = await page.getByTestId('bk-link').count();
  expect(await charted(page)).toBe(rows);
  const legend = page.getByTestId('status-chart').getByRole('button');
  await expect(legend.filter({ hasText: 'Needs Attention' })).toHaveCount(0);
  await expect(legend.filter({ hasText: 'Overdue' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'All' }).first().click();
  await expect.poll(() => charted(page)).toBe(everyone);
});

test('Long notes: a note longer than a paragraph folds with Read more / Show less', async ({
  page,
}) => {
  await page.goto(`${app}/bookkeeping/clients/${GREEN}`);
  const tabs = page.getByRole('tablist', { name: 'Client views' });
  await tabs.getByRole('tab', { name: 'Notes' }).click({ timeout: 60_000 });
  const notes = page.getByTestId('bk-notes');
  await notes.getByRole('button', { name: 'Add Note' }).click();
  const dialog = page.getByRole('dialog');
  const long = Array.from(
    { length: 7 },
    (_, i) => `Fake sentence ${i + 1} about the November bank feed and its receipts.`,
  ).join(' ');
  await dialog.getByLabel('Note', { exact: true }).fill(long);
  await dialog.getByRole('button', { name: /^(Save|Add) Note$/ }).click();

  const item = notes.getByRole('listitem').filter({ hasText: 'Fake sentence 1 about' });
  await expect(item).toBeVisible();
  const more = item.getByRole('button', { name: 'Read more' });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(item).not.toContainText('Fake sentence 7');
  await more.click();
  await expect(item).toContainText('Fake sentence 7');
  const less = item.getByRole('button', { name: 'Show less' });
  await expect(less).toHaveAttribute('aria-expanded', 'true');
  await less.click();
  await expect(item).not.toContainText('Fake sentence 7');
});

test('Portal My Services: the card buttons keep their labels inside, also at 375 px', async ({
  page,
}) => {
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${portal}/lvp/services`);
    const upload = page.getByRole('link', { name: 'Upload Documents' }).first();
    await expect(upload).toBeVisible({ timeout: 60_000 });
    // The label fits its button: nothing spills past the border.
    expect(await upload.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const details = page.getByRole('button', { name: 'View Details' }).first();
    expect(await details.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});

test('N05: Recurring series shows clickable Bookkeeping engagement in Related To', async ({
  page,
}) => {
  // The mock has a series with engagementId = BOOKKEEPING_ENGAGEMENT (0199b6a2-0000-7000-8000-000000000002)
  // Series ID format: 0199c0f0-0b10-7000-8000-000000000001 (for n=1)
  const SERIES_ID = '0199c0f0-0b10-7000-8000-000000000001';
  await page.goto(`${app}/tasks/recurring/${SERIES_ID}`);
  await expect(page.getByTestId('series-detail')).toBeVisible({ timeout: 60_000 });
  // Tasks Review 3 R03 (Tumit): Related To names the engagement by its service and opens that
  // service (its record, or the client's Services tab at it), not always Bookkeeping.
  const relatedTo = page.getByTestId('series-settings').getByTestId('series-related-link');
  // Review 3 follow-up (Dec 17): the one href (the client's Services tab at the engagement)
  // and the service's own label, no either-or.
  await expect(relatedTo).toBeVisible();
  await expect(relatedTo).toContainText('Bookkeeping');
  await expect(relatedTo).toHaveAttribute(
    'href',
    /^\/clients\/[0-9a-f-]{36}\/services\?engagement=0199b6a2-0000-7000-8000-000000000002&from=/,
  );
  await relatedTo.click();
  await expect(page).toHaveURL(
    /\/clients\/[0-9a-f-]{36}\/services\?engagement=0199b6a2-0000-7000-8000-000000000002/,
  );
});

test('N08: from Transactions, the Terms breadcrumb returns to Transactions with the client', async ({
  page,
}) => {
  await page.goto(`${app}/bookkeeping/clients/${GREEN}`);
  const tabs = page.getByRole('tablist', { name: 'Client views' });
  await tabs.getByRole('tab', { name: 'Transactions' }).click({ timeout: 60_000 });
  await expect(page).toHaveURL(/[?&]tab=transactions/);
  await tabs.getByRole('tab', { name: 'Terms' }).click();
  await expect(page).toHaveURL(/\/bookkeeping\/clients\/[0-9a-f-]{36}\/terms/);
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
  // "Clients" opens the Bookkeeping client list, never a missing page.
  await expect(crumbs.getByRole('link', { name: 'Clients' })).toHaveAttribute(
    'href',
    /^\/bookkeeping(\?|$)/,
  );
  await page.getByTestId('terms-crumb-client').click();
  await expect(page).toHaveURL(new RegExp(`/bookkeeping/clients/${GREEN}\\?tab=transactions`));
  await expect(tabs.getByRole('tab', { name: 'Transactions' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('L02: an archived client says so, Owner restores it, and the list can show archived ones', async ({
  page,
}) => {
  await page.goto(`${app}/bookkeeping/clients/${GREEN}`);
  await page.getByRole('button', { name: /^Actions for Green Leaf/ }).click({ timeout: 60_000 });
  await page.getByRole('menuitem', { name: 'Archive Bookkeeping Client' }).click();
  const archive = page.getByRole('dialog', { name: 'Archive Bookkeeping Client' });
  await archive.getByLabel(/Reason/).fill('Fake: left the firm');
  await archive.getByRole('button', { name: 'Archive' }).click();
  await expect(page.getByTestId('bk-archived')).toBeVisible();

  // The list leaves it out until Show Archived Clients, which offers Restore on its row. (In-app
  // links, not a reload: the mock keeps its changes only while the page lives.)
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Bookkeeping' })
    .click();
  await expect(page.getByTestId('bk-link').first()).toBeVisible({ timeout: 60_000 });
  const name = 'Green Leaf';
  await expect(page.getByTestId('bk-link').filter({ hasText: name })).toHaveCount(0);
  await page.getByTestId('bk-show-archived').click();
  await expect(page).toHaveURL(/[?&]archived=1/);
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await row
    .getByRole('button', { name: /actions/i })
    .first()
    .click();
  await page.getByRole('menuitem', { name: 'Restore Bookkeeping Client' }).click();
  await page
    .getByRole('dialog', { name: 'Restore Bookkeeping Client' })
    .getByRole('button', { name: 'Restore' })
    .click();
  await expect(page.getByText('Restored.')).toBeVisible();
  await page.getByTestId('bk-show-archived').click();
  await expect(page.getByTestId('bk-link').filter({ hasText: name })).toHaveCount(1);

  await page.getByTestId('bk-link').filter({ hasText: name }).click();
  await expect(page.getByRole('button', { name: /^Actions for Green Leaf/ })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByTestId('bk-archived')).toHaveCount(0);
});

test('Missing Documents: the tag opens the client’s open document requests, and Back returns', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${app}/bookkeeping`);
  await expect(page.getByTestId('bk-link').first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole('tab', { name: /^Missing Documents/ }).click();
  const tag = page.getByTestId('missing-documents-link').first();
  await expect(tag).toBeVisible();
  const list = page.url();
  await tag.click();
  await expect(page).toHaveURL(
    /\/clients\/[0-9a-f-]{36}\/documents\?requests=open&serviceId=[0-9a-f-]{36}/,
  );
  const requests = page.getByTestId('document-requests');
  await expect(requests).toBeVisible();
  await expect(requests.getByTestId('requests-open-only')).toContainText(/open/i);
  await requests.getByRole('button', { name: 'Show all requests' }).click();
  await expect(requests.getByTestId('requests-open-only')).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(list);
});

test('Firm document preview: the file details never sit on the viewer, on a short screen too', async ({
  page,
}) => {
  for (const [width, height] of [
    [1440, 700],
    [375, 640],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`${app}/bookkeeping/clients/${GREEN}`);
    const recent = page.getByTestId('recent-documents');
    await expect(recent).toBeVisible({ timeout: 60_000 });
    await recent.getByRole('button', { name: 'View Fake_Bank_Statement_November.pdf' }).click();
    const box = page.getByTestId('document-preview');
    const viewer = box.getByTestId('document-viewer');
    await expect(viewer.getByTestId('viewer-pages')).toHaveText('2', { timeout: 30_000 });
    const outer = (await box.boundingBox())!;
    const drawn = (await viewer.boundingBox())!;
    const details = (await page.getByTestId('document-quick-view').boundingBox())!;
    // The viewer (toolbar and pages) stays inside its box, and the details start below it.
    expect(drawn.y + drawn.height).toBeLessThanOrEqual(outer.y + outer.height + 1);
    expect(details.y).toBeGreaterThanOrEqual(drawn.y + drawn.height);
    await expect(viewer.getByRole('button', { name: 'Zoom in' })).toBeVisible();
    // A long file name wraps: the dialog never scrolls sideways.
    const dialog = page.locator('dialog[open]');
    expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: test.info().outputPath(`firm-document-preview-${width}.png`) });
    await page.keyboard.press('Escape');
  }
});
