import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

// Tax Planning Review 3 follow-ups (firmivra-team #76, the owner's answers in #93), in mock mode
// as an Owner. R10: the "Check status" flag also stands in the Clients tab and in the client's
// Services tab. R01: a closed plan's own PDF is a "Working copy (not the sent version)" with the
// way to its final PDF in Version History. R13: a new plan's entity type starts from the client's
// own entity type in Clients when that maps to one preset, and is left to the staff member when
// it maps to none. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const base = `${app}/tax-planning`;
const year = new Date().getUTCFullYear();
const jamie = '0199b6a1-0000-7000-8000-000000000001';

/** The older records the mock seeds for this tab only (a status with nothing recorded behind it). */
const withOlderRecords = (page: Page) =>
  page.addInitScript(() => sessionStorage.setItem('firmivra-mock:tax-plan-older', 'on'));
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const action = (page: Page, name: string) =>
  page.getByTestId('workflow-actions').getByRole('button', { name, exact: true });
/** Clicks a Download PDF control and reads the saved file. */
const saved = async (page: Page, click: () => Promise<void>) => {
  const download = page.waitForEvent('download');
  await click();
  const file = await download;
  return {
    name: file.suggestedFilename(),
    text: (await readFile(await file.path())).toString('latin1'),
  };
};
const openReview = async (page: Page, client: string, plan: string) => {
  await page.goto(`${base}/clients`);
  await page.getByTestId('tp-clients').getByLabel('Search clients').fill(client);
  await page.getByRole('link', { name: plan }).click();
  await expect(page.getByTestId('plan-workflow')).toBeVisible({ timeout: 60_000 });
  await page
    .getByTestId('stepper')
    .getByRole('link', { name: /Review & Save/ })
    .click();
  await expect(page.getByTestId('step-review')).toBeVisible();
};

test('R10: the Clients tab flags a plan whose status and record disagree, and only that plan', async ({
  page,
}) => {
  await withOlderRecords(page);
  await page.goto(`${base}/clients`);
  const list = page.getByTestId('tp-clients');
  await list.getByLabel('Search clients or plans').fill('Older Plan');
  const row = list.getByRole('row', { name: /Marcus Johnson/ });
  await expect(row).toContainText('Implemented');
  const flag = row.getByTestId('status-conflict-flag').first();
  await expect(flag).toContainText('Check status');
  // The flag carries the plan's own words (its title, and for a screen reader).
  await expect(flag).toHaveAttribute(
    'title',
    /This plan shows Implemented, but it has no recorded finalized version/,
  );
  await page.screenshot({ path: test.info().outputPath('clients-tab-flag.png') });

  // A plan whose record backs its status carries no flag.
  await list.getByLabel('Search clients or plans').fill('Sarah');
  const backed = list.getByRole('row', { name: /Sarah Mitchell/ });
  await expect(backed).toBeVisible();
  await expect(backed.getByTestId('status-conflict-flag')).toHaveCount(0);

  // The flag opens nothing by itself: the plan says what is wrong and how to put it right.
  await list.getByLabel('Search clients or plans').fill('Older Plan');
  await row
    .getByRole('link', { name: /Older Plan/ })
    .first()
    .click();
  await expect(page.getByTestId('status-conflict')).toContainText(
    'This plan shows Implemented, but it has no recorded finalized version',
  );
});

test('R10: the client’s Services tab and Active Services flag the Tax Planning plan the same way', async ({
  page,
}) => {
  await withOlderRecords(page);
  await page.goto(`${app}/clients/${jamie}/services`);
  const services = page.getByTestId('client-services');
  const planning = services
    .getByTestId('client-service')
    .filter({ has: page.getByRole('link', { name: 'Open Tax Planning' }) });
  await expect(planning).toHaveCount(1);
  const flag = planning.getByTestId('status-conflict-flag');
  await expect(flag).toContainText('Check status');
  await expect(flag).toHaveAttribute('title', /This plan shows Implemented/);
  // Only the Tax Planning service carries it.
  await expect(services.getByTestId('status-conflict-flag')).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath('services-tab-flag.png') });

  // Open Tax Planning opens that plan, which names the conflict.
  await planning.getByRole('link', { name: 'Open Tax Planning' }).click();
  await page.waitForURL(/\/tax-planning\/plans\/[0-9a-f-]+\/edit(\?|$)/, { timeout: 60_000 });
  await expect(page.getByTestId('status-conflict')).toContainText('This plan shows Implemented');

  // Overview's Active Services shows the same flag beside the service.
  await page.goto(`${app}/clients/${jamie}`);
  await expect(
    page.getByTestId('active-services').getByTestId('status-conflict-flag'),
  ).toContainText('Check status');
});

test('R10: without a conflict the Services tab shows no flag', async ({ page }) => {
  await page.goto(`${app}/clients/${jamie}/services`);
  const services = page.getByTestId('client-services');
  await expect(services.getByRole('link', { name: 'Open Tax Planning' })).toBeVisible();
  await expect(services.getByTestId('status-conflict-flag')).toHaveCount(0);
});

test('R01: a closed plan’s PDF is a working copy, with its final PDF in Version History', async ({
  page,
}) => {
  await openReview(page, 'Mitchell', `${year} Tax Plan`);
  await action(page, 'Finalize Plan').click();
  await expect(page.getByText('Plan finalized.')).toBeVisible();
  const pdf = page.getByTestId('plan-pdf');
  const final = await saved(page, () => pdf.getByRole('button', { name: 'Download PDF' }).click());
  const version = /-v(\d+)\.pdf$/.exec(final.name)![1]!;

  await action(page, 'Close Plan').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close Plan' }).click();
  await expect(page.getByText('Plan closed.')).toBeVisible();

  // The note says what this copy is, never "Draft".
  await expect(pdf.getByTestId('plan-pdf-working-copy')).toHaveText(
    'Working copy (not the sent version).',
  );
  await expect(pdf.getByTestId('plan-pdf-note')).not.toContainText('Draft');
  await expect(pdf.getByTestId('plan-pdf-final')).toContainText(
    `The final PDF is Version ${version} in Version History`,
  );
  await page.screenshot({ path: test.info().outputPath('working-copy-note.png'), fullPage: true });

  // Its own PDF is marked as a working copy and names the final version.
  const copy = await saved(page, () => pdf.getByRole('button', { name: 'Download PDF' }).click());
  expect(copy.name).toBe(`${year}-Tax-Plan-${year}-working-copy.pdf`);
  expect(copy.text).toContain('(WORKING COPY)');
  expect(copy.text).toContain(`Tax year ${year} - Working copy \\(not the sent version\\)`);
  expect(copy.text).toContain(`The final PDF is Version ${version}`);
  expect(copy.text).not.toContain('(DRAFT)');

  // The link goes to Version History, and the final PDF opens from the note.
  await pdf.getByRole('link', { name: 'Version History' }).click();
  await expect(page).toHaveURL(/#plan-version-history$/);
  await expect(page.getByTestId('plan-versions')).toBeInViewport();
  await pdf.getByTestId('plan-pdf-final-open').click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Preview PDF' });
  await expect(dialog.getByTestId('plan-pdf-preview')).toHaveAttribute(
    'data-file',
    new RegExp(`-v${version}\\.pdf$`),
  );
  await expect(
    dialog.getByTestId('plan-pdf-preview').getByTestId('pdf-page').first(),
  ).toHaveAttribute('data-drawn', 'true', { timeout: 30_000 });
  // The final PDF is the file it was before the plan was closed.
  const again = await saved(page, () =>
    dialog.getByRole('button', { name: 'Download PDF' }).click(),
  );
  expect(again.name).toBe(final.name);
  expect(again.text).toBe(final.text);
});

test('R01: a closed plan that never kept a version says so; a plan in progress is still a Draft', async ({
  page,
}) => {
  await openReview(page, 'Mitchell', `${year} Tax Plan`);
  const pdf = page.getByTestId('plan-pdf');
  await expect(pdf.getByTestId('plan-pdf-note')).toContainText(
    'marked Draft until it is finalized',
  );
  await expect(pdf.getByTestId('plan-pdf-working-copy')).toHaveCount(0);

  await action(page, 'Close Plan').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close Plan' }).click();
  await expect(page.getByText('Plan closed.')).toBeVisible();
  await expect(pdf.getByTestId('plan-pdf-working-copy')).toBeVisible();
  await expect(pdf.getByTestId('plan-pdf-final')).toHaveText(
    'No final version was kept for this plan.',
  );
  const copy = await saved(page, () => pdf.getByRole('button', { name: 'Download PDF' }).click());
  expect(copy.name).toMatch(/-working-copy\.pdf$/);
  expect(copy.text).toContain('No final version was kept.');
});

test('R13: a new plan’s entity type starts from the client’s entity type in Clients, when it maps to one preset', async ({
  page,
}) => {
  await page.goto(`${base}/plans/new`);
  const details = page.getByTestId('step-client');
  const client = details.getByLabel('Client *');
  const entity = details.getByLabel('Entity Type *');
  await expect(client.getByRole('option', { name: 'Davis Consulting' })).toBeAttached();
  await expect(entity).toHaveValue('');
  await expect(details.getByTestId('entity-prefill-note')).toHaveCount(0);

  // S Corporation in Clients is the S Corp preset.
  await client.selectOption({ label: 'Davis Consulting' });
  await expect(entity).toHaveValue('S Corp');
  await expect(details.getByTestId('entity-prefill-note')).toContainText(
    'From the client’s entity type in Clients',
  );
  await page.screenshot({ path: test.info().outputPath('entity-prefill.png') });

  // "Small Business" maps to no single preset: nothing is prefilled, the staff member picks.
  await client.selectOption({ label: 'Green Leaf Café LLC' });
  await expect(entity).toHaveValue('');
  await expect(details.getByTestId('entity-prefill-note')).toHaveCount(0);
  await entity.selectOption('LLC');
  await expect(entity).toHaveValue('LLC');
  await expect(details.getByTestId('entity-prefill-note')).toHaveCount(0);

  // Another client with a preset takes its own; an individual is Individual.
  await client.selectOption({ label: 'Sarah Mitchell' });
  await expect(entity).toHaveValue('Individual');
  await client.selectOption({ label: 'Walker Properties' });
  await expect(entity).toHaveValue('Partnership');

  // The staff member's own choice stands when the next client maps to none.
  await entity.selectOption('C Corp');
  await client.selectOption({ label: 'Thompson Holdings' });
  await expect(entity).toHaveValue('C Corp');

  // A custom type can still be typed over a prefill.
  await client.selectOption({ label: 'Davis Consulting' });
  await expect(entity).toHaveValue('S Corp');
  await entity.selectOption('OTHER');
  await details.getByLabel('Custom entity type *').fill('Family trust (fake)');
  await expect(details.getByLabel('Custom entity type *')).toHaveValue('Family trust (fake)');
  await expect(details.getByTestId('entity-prefill-note')).toHaveCount(0);
});

test('R13: the prefilled entity type is saved with the new plan', async ({ page }) => {
  await page.goto(`${base}/plans/new`);
  const details = page.getByTestId('step-client');
  await expect(
    details.getByLabel('Client *').getByRole('option', { name: 'Davis Consulting' }),
  ).toBeAttached();
  await details.getByLabel('Client *').selectOption({ label: 'Davis Consulting' });
  await expect(details.getByLabel('Entity Type *')).toHaveValue('S Corp');
  await details.getByLabel('Plan Name *').fill('R13 prefill plan (synthetic)');
  await page.getByRole('button', { name: 'Save as Draft' }).first().click();
  await page.waitForURL(/\/plans\/[0-9a-f-]+\/edit/, { timeout: 60_000 });
  await expect(page.getByLabel('Plan Name *')).toHaveValue('R13 prefill plan (synthetic)');
  await expect(page.getByTestId('step-client').getByLabel('Entity Type *')).toHaveValue('S Corp');
});

test('390 px: the flags, the working-copy note and the prefill note do not scroll sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await withOlderRecords(page);
  await page.goto(`${app}/clients/${jamie}/services`);
  await expect(
    page.getByTestId('client-services').getByTestId('status-conflict-flag'),
  ).toBeVisible();
  expect(await noSidewaysScroll(page)).toBeTruthy();

  await page.goto(`${base}/plans/new`);
  const details = page.getByTestId('step-client');
  await expect(
    details.getByLabel('Client *').getByRole('option', { name: 'Davis Consulting' }),
  ).toBeAttached();
  await details.getByLabel('Client *').selectOption({ label: 'Davis Consulting' });
  await expect(details.getByTestId('entity-prefill-note')).toBeVisible();
  expect(await noSidewaysScroll(page)).toBeTruthy();

  await openReview(page, 'Mitchell', `${year} Tax Plan`);
  await action(page, 'Close Plan').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close Plan' }).click();
  await expect(page.getByTestId('plan-pdf-working-copy')).toBeVisible();
  expect(await noSidewaysScroll(page)).toBeTruthy();
});
