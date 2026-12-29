// Client Portal Review 3 R10 and N1: an invoice email's View or Pay link opens that one invoice
// without signing in: an open one is paid there, a paid or canceled one says so, and an ended link
// says how to get a new one. Signing in stays its own button. Mock mode; synthetic data.
import { expect, type Page, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/mock/arfan-screenshots/client-portal';
const link = (name: string) => portal(`/lvp/pay#token=${`mock-pay-link-${name}-`.padEnd(43, '0')}`);

test.describe.configure({ timeout: 180_000 });

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);

test('R10: an open invoice is seen and paid without signing in', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(link('due'));
  const screen = page.getByTestId('pay-link');
  await expect(screen.getByRole('heading', { level: 1 })).toContainText('Invoice INV-', {
    timeout: 60_000,
  });
  // The token leaves the address bar.
  await expect(page).toHaveURL(/\/lvp\/pay\?invoice=[0-9a-f-]+$/);
  const pay = screen.getByRole('button', { name: /^Pay INV-.* now$/ });
  await expect(pay).toBeVisible();
  await expect(screen.getByRole('link', { name: 'Sign In to Client Portal' })).toHaveAttribute(
    'href',
    '/lvp/sign-in',
  );
  await page.screenshot({ path: `${shots}/r10-pay-link-open.png`, fullPage: true });

  await pay.click();
  const tip = page.getByRole('dialog');
  if (await tip.isVisible()) await tip.getByRole('button', { name: /^Pay|Continue/ }).click();
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('firmivra-mock:last-checkout')))
    .toContain('INV-');

  // A reload still opens it, and coming back from Stripe says what happened.
  const here = page.url();
  await page.goto(`${here}&checkout=success`);
  await expect(screen.getByTestId('pay-processing')).toContainText('Your payment was submitted', {
    timeout: 60_000,
  });
  await expect(pay).toHaveCount(0);
  await page.goto(`${here}&checkout=canceled`);
  await expect(screen.getByTestId('pay-canceled')).toContainText('Nothing was charged');
  await expect(pay).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await noSideScroll(page);
  await page.screenshot({ path: `${shots}/r10-pay-link-phone.png`, fullPage: true });
});

test('N1: a paid invoice says Already paid with its receipt', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(link('paid'));
  const screen = page.getByTestId('pay-link');
  await expect(screen.getByTestId('already-paid')).toContainText('Already paid', {
    timeout: 60_000,
  });
  await expect(screen.getByTestId('pay-link-receipts').getByRole('listitem')).not.toHaveCount(0);
  await expect(screen.getByRole('button', { name: /^Pay / })).toHaveCount(0);
  await page.screenshot({ path: `${shots}/n1-pay-link-paid.png`, fullPage: true });
});

test('R10: a canceled invoice shows its status and no Pay', async ({ page }) => {
  await page.goto(link('canceled'));
  const screen = page.getByTestId('pay-link');
  await expect(screen.getByTestId('invoice-canceled')).toContainText('There is nothing to pay', {
    timeout: 60_000,
  });
  await expect(screen.getByRole('button', { name: /^Pay / })).toHaveCount(0);
});

test('N1: an expired link says how to get a new one, not a sign-in page', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(link('ended'));
  const screen = page.getByTestId('pay-link-ended');
  await expect(screen.getByRole('heading', { name: 'This Payment Link Has Expired' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(screen).toContainText('to send the invoice again');
  await expect(page).toHaveURL(/\/lvp\/pay/);
  await page.screenshot({ path: `${shots}/n1-pay-link-expired.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await noSideScroll(page);
  // Opened with no link at all, it says the same.
  await page.goto(portal('/lvp/pay'));
  await expect(screen).toBeVisible({ timeout: 60_000 });
});

test('R10: the firm turns off the links it emailed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  const open = page.locator('a[href^="/invoices/0"]').first();
  await expect(open).toBeVisible({ timeout: 60_000 });
  const hrefs = await page
    .locator('a[href^="/invoices/0"]')
    .evaluateAll((links) => [...new Set(links.map((a) => a.getAttribute('href')!))]);
  const button = page.getByRole('button', { name: 'Turn Off Email Links' });
  for (const href of hrefs) {
    await page.goto(app(href));
    await expect(page.getByRole('button', { name: 'Preview' })).toBeVisible({ timeout: 60_000 });
    if (await button.isVisible()) break;
  }
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Turn Off Email Links' });
  await expect(dialog).toContainText('stops working now');
  await page.screenshot({ path: `${shots}/r10-turn-off-links.png` });
  await dialog.getByRole('button', { name: 'Turn Off Links' }).click();
  await expect(page.getByTestId('invoice-notice')).toContainText('1 emailed link turned off');
  await button.click();
  await dialog.getByRole('button', { name: 'Turn Off Links' }).click();
  await expect(page.getByTestId('invoice-notice')).toContainText(
    'No emailed link was still working.',
  );
});
