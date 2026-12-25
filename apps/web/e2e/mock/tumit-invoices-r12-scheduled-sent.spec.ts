import { expect, type Locator, type Page, test } from '@playwright/test';

// Invoices Review 3 R12: Scheduled and Sent read apart (teal with a clock, blue with a paper
// plane); a scheduled invoice is never counted as sent before it goes; the Sent tab keeps every
// dispatched invoice once it is paid or overdue; Draft and Not Sent keep their grey. Mock mode as
// the Owner: INV-2026-0106 is scheduled, INV-2026-0107 a draft, INV-2026-0081 paid and
// INV-2026-0098 overdue (both emailed). Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 240_000 });

/** A badge with this exact label inside `scope`. */
const badge = (scope: Locator, label: string) =>
  scope.locator('span.rounded-pill').filter({ hasText: new RegExp(`^${label}$`) });
/** A badge's background class, as a whole class name (`bg-info-soft`, never `bg-info`). */
const tone = (cls: string) => new RegExp(`(^|\\s)${cls}(\\s|$)`);

/** The list's rows for one search, under one tab. */
async function rowsFor(page: Page, search: string, tab: RegExp) {
  await page
    .getByRole('tablist', { name: 'Invoice views' })
    .getByRole('tab', { name: tab })
    .click();
  await page.getByLabel('Search invoices').fill(search);
  return page.getByTestId('invoice-row');
}

test('Scheduled and Sent badges read apart; Draft stays grey', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  const rows = page.getByTestId('invoice-row');
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });

  const scheduled = await rowsFor(page, '0106', /^All/);
  await expect(scheduled).toHaveCount(1);
  await expect(badge(scheduled, 'Scheduled')).toHaveClass(tone('bg-teal-soft'));
  await expect(badge(scheduled, 'Scheduled').locator('svg')).toHaveCount(1);
  // Not dispatched yet: no Sent tag beside it.
  await expect(badge(scheduled, 'Sent')).toHaveCount(0);

  const paid = await rowsFor(page, '0081', /^All/);
  await expect(badge(paid, 'Paid')).toHaveClass(tone('bg-success-soft'));
  const overdue = await rowsFor(page, '0098', /^All/);
  await expect(badge(overdue, 'Overdue')).toHaveClass(tone('bg-danger-soft'));
  // The overdue one was emailed: its Sent tag is blue with a paper plane.
  await expect(badge(overdue, 'Sent')).toHaveClass(tone('bg-info-soft'));
  await expect(badge(overdue, 'Sent').locator('svg')).toHaveCount(1);

  const draft = await rowsFor(page, '0107', /^All/);
  await expect(badge(draft, 'Draft')).toHaveClass(tone('bg-disabled'));
  await expect(badge(draft, 'Draft').locator('svg')).toHaveCount(0);
});

test('the Sent tab keeps paid and overdue invoices, never a scheduled one or a draft', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  await expect(page.getByTestId('invoice-row').first()).toBeVisible({ timeout: 60_000 });
  for (const [search, count] of [
    ['0081', 1],
    ['0098', 1],
    ['0106', 0],
    ['0107', 0],
  ] as const) {
    const rows = await rowsFor(page, search, /^Sent/);
    await expect(rows, `INV-2026-${search} under Sent`).toHaveCount(count);
  }
  // The scheduled one is under Scheduled, and only there.
  await expect(await rowsFor(page, '0106', /^Scheduled/)).toHaveCount(1);
});

test('Send Now on a scheduled invoice makes it Sent; Publish to Portal stays Not Sent', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  await expect(page.getByTestId('invoice-row').first()).toBeVisible({ timeout: 60_000 });
  const scheduled = await rowsFor(page, '0106', /^All/);
  await scheduled.getByRole('link', { name: 'INV-2026-0106' }).click();
  const status = page.getByTestId('invoice-detail-status');
  await expect(status).toContainText('Scheduled', { timeout: 60_000 });
  await expect(status).not.toContainText('Sent');
  await page.getByRole('button', { name: 'Send Now' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send Now' }).click();
  await expect(status).toContainText('Sent', { timeout: 60_000 });
  await expect(badge(status, 'Sent')).toHaveClass(tone('bg-info-soft'));

  // A draft published to the portal only (no email) is open but Not Sent, in grey.
  await page.goto(app('/invoices'));
  const draft = await rowsFor(page, '0107', /^All/);
  await draft.getByRole('link', { name: 'INV-2026-0107' }).click();
  await page.getByRole('button', { name: 'Publish to Portal' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publish to Portal' }).click();
  await expect(page.getByTestId('invoice-notice')).toHaveText(
    'INV-2026-0107 published to the client portal. No email was sent.',
    { timeout: 60_000 },
  );
  await expect(badge(status, 'Not Sent')).toHaveClass(tone('bg-disabled'));
  // Back in the app (a reload would start the mock data over).
  await page.goBack();
  await expect(await rowsFor(page, '0107', /^Sent/)).toHaveCount(0);
  await expect(await rowsFor(page, '0107', /^Not Sent/)).toHaveCount(1);
});

test('the badges stay readable on a phone (390 px)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app('/invoices'));
  await page.getByLabel('Search invoices').fill('0106');
  // The phone list: one card per invoice.
  const cards = page.getByTestId('invoice-card');
  const scheduled = badge(cards, 'Scheduled').first();
  await expect(scheduled).toBeVisible({ timeout: 60_000 });
  await expect(scheduled).toHaveClass(tone('bg-teal-soft'));
  await page.getByLabel('Search invoices').fill('0098');
  const sent = badge(cards, 'Sent').first();
  await expect(sent).toBeVisible();
  // Each badge fits on the screen, whole.
  for (const b of [sent, badge(cards, 'Overdue').first()]) {
    const box = await b.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  }
});
