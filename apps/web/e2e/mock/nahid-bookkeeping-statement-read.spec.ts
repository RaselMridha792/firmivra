import { expect, test, type Page } from '@playwright/test';

// Bookkeeping Review 3 (Flow-N12): the Statement Check on a reconciliation. The attached
// statement is read and its figures and lines are shown next to the reconciliation and its ledger;
// nothing changes until staff choose "Use These Figures" or "Mark Matched Lines Cleared". A scan
// says so instead of guessing. Mock mode, as an Owner (mocks/bookkeeping.ts: the mock builds a
// statement from Green Leaf's checking lines, with one line the ledger lacks; its card, with no
// ledger lines, is a scan).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const GREEN = '0199c0f0-b100-7000-8000-000000000001';

const startWithStatement = async (page: Page, account: string) => {
  await page.goto(`${app}/bookkeeping/clients/${GREEN}?tab=reconciliation`);
  const panel = page.getByTestId('reconciliation-panel');
  await panel.getByRole('button', { name: `Start reconciling ${account}` }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Beginning balance ($)').fill('1000');
  await dialog.getByLabel('Ending balance ($)').fill('2000');
  await dialog.getByRole('button', { name: 'Start Reconciling' }).click();
  await expect(page).toHaveURL(/\/bookkeeping\/reconciliations\//);
  // No statement yet: nothing to read.
  await expect(page.getByRole('button', { name: 'Read Statement' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Attach Statement' }).click();
  await page
    .getByRole('dialog', { name: 'Attach Statement' })
    .getByLabel('Statement')
    .setInputFiles({
      name: 'Synthetic statement.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 synthetic'),
    });
  await page.getByRole('dialog').getByRole('button', { name: 'Attach' }).click();
  await expect(page.getByText('Statement attached.')).toBeVisible();
};

test('the Statement Check proposes figures and lines, and changes nothing until staff choose', async ({
  page,
}) => {
  await startWithStatement(page, 'Business Checking');
  const figures = page.getByTestId('recon-figures');
  await expect(figures).toContainText('$1,000.00');

  await page.getByRole('button', { name: 'Read Statement' }).click();
  const check = page.getByTestId('statement-read');
  await expect(check.getByRole('heading', { name: 'Statement Check' })).toBeVisible();
  await expect(check).toContainText('Read from Synthetic statement.pdf · 1 page.');

  // The figures, each with the page and the printed line, next to the reconciliation's.
  const table = check.getByTestId('statement-read-figures');
  const begin = table.getByRole('row', { name: /Beginning balance/ });
  await expect(begin).toContainText('$10,000.00');
  await expect(begin).toContainText('Page 1: “Beginning Balance $10,000.00”');
  await expect(begin).toContainText('$1,000.00');
  // Reading saved nothing.
  await expect(figures).not.toContainText('$10,000.00');

  // The lines: matched, one not in the ledger, one in the ledger only; they add up.
  const summary = check.getByTestId('statement-read-summary');
  await expect(
    summary.getByRole('listitem').filter({ hasText: 'Not in the ledger' }),
  ).toContainText('1');
  await expect(
    summary.getByRole('listitem').filter({ hasText: 'In the ledger only' }),
  ).toContainText('1');
  await expect(check.getByTestId('statement-read-check')).toContainText('The lines read add up');
  const lines = check.getByTestId('statement-read-lines');
  await expect(lines.getByRole('row', { name: /Fake Office Supplies/ })).toContainText(
    'Not in the ledger',
  );
  await expect(check).toContainText("Enter them in the client's accounting software");
  await expect(check.getByRole('link', { name: 'Transactions' })).toHaveAttribute(
    'href',
    `/bookkeeping/clients/${GREEN}?tab=transactions`,
  );
  await expect(check.getByTestId('statement-read-ledger-only').getByRole('listitem')).toHaveCount(
    1,
  );
  await check.screenshot({ path: 'e2e/screenshots/n12-statement-check.png' });

  // "Use These Figures" saves the statement's figures to the reconciliation.
  await check.getByRole('button', { name: 'Use These Figures' }).click();
  await expect(page.getByText('Statement figures saved.')).toBeVisible();
  await expect(figures).toContainText('$10,000.00');
  await expect(check.getByRole('button', { name: 'Use These Figures' })).toBeDisabled();

  // "Mark Matched Lines Cleared" ticks the matched lines; the check shows them cleared.
  const clear = check.getByRole('button', { name: /^Mark \d+ Matched Lines? Cleared$/ });
  await clear.click();
  await expect(page.getByText('Matched lines marked cleared.')).toBeVisible();
  await expect(clear).toHaveCount(0);
  await expect(lines.getByText('Matched · Cleared').first()).toBeVisible();
  await expect(lines.getByText('Matched', { exact: true })).toHaveCount(0);
  const items = page.getByTestId('recon-items');
  await expect(items.getByRole('checkbox', { checked: true }).first()).toBeVisible();
  await check.screenshot({ path: 'e2e/screenshots/n12-statement-check-applied.png' });

  await check.getByRole('button', { name: 'Close Check' }).click();
  await expect(check).toHaveCount(0);
});

test('a scanned statement says so and proposes nothing', async ({ page }) => {
  await startWithStatement(page, 'Business Credit Card');
  await page.getByRole('button', { name: 'Read Statement' }).click();
  const check = page.getByTestId('statement-read');
  await expect(check.getByTestId('statement-read-outcome')).toHaveText(
    'This statement is a scan: it has no text to read. Enter the dates and balances by hand.',
  );
  await expect(check.getByRole('button', { name: 'Use These Figures' })).toHaveCount(0);
  await check.screenshot({ path: 'e2e/screenshots/n12-statement-scan.png' });
});

test('the Statement Check has no sideways scroll at 375 px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await startWithStatement(page, 'Business Checking');
  await page.getByRole('button', { name: 'Read Statement' }).click();
  await expect(page.getByTestId('statement-read-figures')).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(375);
});
