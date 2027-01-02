// A printed invoice longer than one page keeps its totals below its last line: the client's invoice
// and the page an invoice email opens. Mock mode; synthetic data.
import { expect, type Page, test } from '@playwright/test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const ROWS = 48;

/** How far down the printed pages each text is: page after page, top to bottom. */
async function printed(page: Page): Promise<Map<string, number>> {
  const bytes = await page.pdf({ format: 'Letter' });
  const pdf = await getDocument({ data: new Uint8Array(bytes) }).promise;
  const down = new Map<string, number>();
  for (let n = 1; n <= pdf.numPages; n++) {
    const sheet = await pdf.getPage(n);
    const { height } = sheet.getViewport({ scale: 1 });
    for (const item of (await sheet.getTextContent()).items)
      if ('str' in item) down.set(item.str.trim(), n * height - Number(item.transform[5]));
  }
  return down;
}

async function expectTotalsBelowLines(page: Page) {
  // The table of a wide screen, with enough lines for a second page.
  await page.getByRole('table', { name: 'Invoice lines' }).evaluate((table, rows) => {
    const body = table.querySelector('tbody')!;
    const row = body.rows[0]!;
    for (let n = 1; n <= rows; n++) {
      const copy = row.cloneNode(true) as HTMLTableRowElement;
      copy.cells[0]!.textContent = `Example-line-${n}`;
      body.append(copy);
    }
  }, ROWS);
  const down = await printed(page);
  const last = down.get(`Example-line-${ROWS}`);
  expect(last).toBeDefined();
  expect(last!).toBeGreaterThan(down.get('Example-line-1')!);
  const totals = ['Subtotal', 'Total', 'Paid', 'Balance due'].map((label) => down.get(label)!);
  expect(totals[0]! - last!).toBeGreaterThan(10);
  expect(totals).toEqual([...totals].sort((a, b) => a - b));
}

test('a long invoice prints its totals below the last line', async ({ page }) => {
  await page.goto(portal('/lvp/invoices'));
  await page.getByRole('link', { name: 'View INV-2026-0012' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Invoice INV-2026-0012', {
    timeout: 60_000,
  });
  await expectTotalsBelowLines(page);
});

test("so does the page an invoice email's link opens", async ({ page }) => {
  await page.goto(portal(`/lvp/pay#token=${'mock-pay-link-due-'.padEnd(43, '0')}`));
  await expect(page.getByTestId('pay-link').getByRole('heading', { level: 1 })).toContainText(
    'Invoice INV-',
    { timeout: 60_000 },
  );
  await expectTotalsBelowLines(page);
});
