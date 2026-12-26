// Client Portal Review 3 R10: the emailed Payment Link opens the invoice, a settling bank payment
// is not called a card, Share PDF hands over the file, and the list covers more than 100 invoices.
// Mock mode, as the client. Synthetic data.
import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

async function openInvoice(page: Page, number: string) {
  await page.goto(portal('/lvp/invoices'));
  await page.getByRole('link', { name: `View ${number}` }).click({ timeout: 60_000 });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Invoice ${number}`, {
    timeout: 60_000,
  });
}

/** A browser that can share files; what it was asked to share is kept on window. */
async function sharing(page: Page, refuseFirst = false) {
  await page.addInitScript((refuse) => {
    const w = window as unknown as { shared: string[] };
    w.shared = [];
    let refused = !refuse;
    // The mock's PDF is a data: address, which the site's own policy does not fetch.
    const real = window.fetch.bind(window);
    window.fetch = (input, init) =>
      typeof input === 'string' && input.startsWith('data:')
        ? Promise.resolve(new Response('%PDF-1.4 synthetic'))
        : real(input, init);
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: (data: ShareData) => {
        if (!refused) {
          refused = true;
          return Promise.reject(new DOMException('late', 'NotAllowedError'));
        }
        const file = data.files?.[0];
        w.shared.push(`${file?.name}|${file?.type}|${data.url ?? 'no link'}`);
        return Promise.resolve();
      },
    });
  }, refuseFirst);
}
const shared = (page: Page) =>
  page.evaluate(() => (window as unknown as { shared: string[] }).shared);

test('an emailed payment link opens that invoice', async ({ page }) => {
  await openInvoice(page, 'INV-2026-0012');
  const address = page.url();
  await page.goto(`${address}/pay`);
  await expect(page).toHaveURL(address);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Invoice INV-2026-0012', {
    timeout: 60_000,
  });
});

test('a bank payment still processing says bank transfer, not Card', async ({ page }) => {
  await openInvoice(page, 'INV-2026-0100');
  const payments = page.getByTestId('invoice-payments');
  await expect(payments).toContainText('Bank transfer (ACH)');
  await expect(payments).toContainText('(processing)');
  await expect(payments).not.toContainText('Card');
});

test('Share PDF hands over the file itself, never a link', async ({ page }) => {
  await sharing(page);
  await openInvoice(page, 'INV-2026-0012');
  await page.getByRole('button', { name: 'Share PDF' }).click();
  await expect.poll(() => shared(page)).toEqual(['INV-2026-0012.pdf|application/pdf|no link']);
  await expect(page.getByText('The PDF could not be shared')).toHaveCount(0);
});

test('a slow PDF is kept and shared on the next click', async ({ page }) => {
  await sharing(page, true);
  await openInvoice(page, 'INV-2026-0012');
  await page.getByRole('button', { name: 'Share PDF' }).click();
  await expect(page.getByText('The PDF is ready.')).toBeVisible();
  await page.getByRole('button', { name: 'Share PDF' }).click();
  await expect.poll(() => shared(page)).toHaveLength(1);
  await expect(page.getByText('The PDF is ready.')).toHaveCount(0);
});

test('a browser that cannot share files keeps Download PDF only', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true }),
  );
  await openInvoice(page, 'INV-2026-0012');
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Share PDF' })).toHaveCount(0);
});

test('Past Invoices covers more than the first 100 invoices', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('firmivra-mock:portal-invoices', 'many'));
  // Past the first 100 rows: the 13th page of ten.
  await page.goto(portal('/lvp/invoices?show=PAID&pastPage=13'));
  await expect(
    page
      .getByRole('table', { name: 'Past invoices' })
      .getByText(/^INV-2020-01[12]\d$/)
      .first(),
  ).toBeVisible({ timeout: 60_000 });
});
