// Client Portal Review 3 R13: Help sits beside Log Out on every portal page and opens Contact
// Support with the firm's contact and Send a Message. Mock mode, as the client. Synthetic data.
import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

for (const path of ['/lvp/home', '/lvp/services']) {
  test(`${path}: Help beside Log Out opens Contact Support`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(portal(path));
    const menu = page.getByRole('navigation', { name: 'Main' });
    const help = menu.getByRole('button', { name: 'Help' });
    await expect(help).toBeVisible({ timeout: 60_000 });
    await expect(menu.getByRole('button', { name: 'Log Out' })).toBeVisible();
    await help.click();
    const dialog = page.getByRole('dialog', { name: 'Contact Support' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('link', { name: /Send a Message/ })).toBeVisible();
    // A dialog in the middle of the page, not squeezed into the phone menu's drawer.
    const box = await dialog.boundingBox();
    expect(box!.x).toBeGreaterThan(240);
    expect(box!.width).toBeGreaterThan(300);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
}

test('the phone menu has Help too', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal('/lvp/home'));
  await page.getByRole('button', { name: 'Open menu' }).click();
  const drawer = page.getByRole('dialog', { name: 'Portal menu' });
  await drawer.getByRole('button', { name: 'Help' }).click();
  const dialog = page.getByRole('dialog', { name: 'Contact Support' });
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  // The menu gives way to it, and it fits the phone.
  await expect(drawer).toBeHidden();
  const box = await dialog.boundingBox();
  expect(box!.width).toBeGreaterThan(300);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
});

async function openInvoice(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/invoices'));
  await page.getByRole('link', { name: 'View INV-2026-0012' }).click({ timeout: 60_000 });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Invoice INV-2026-0012', {
    timeout: 60_000,
  });
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Help' })
    .click();
  return page.getByTestId('help-dialog');
}

test('the open record is mentioned only when the client ticks it, and can be edited out', async ({
  page,
}) => {
  const help = await openInvoice(page);
  await expect(help).toContainText('Receipts & Invoices');
  const mention = help.getByRole('checkbox', { name: 'Also mention Invoice INV-2026-0012' });
  await expect(mention).not.toBeChecked();
  await mention.check();
  await help.getByRole('link', { name: 'Send a Message' }).click();
  const message = page.getByRole('dialog', { name: 'Contact Support' }).getByLabel('Message');
  await expect(message).toHaveValue(/Reference: Invoice INV-2026-0012/, { timeout: 60_000 });
  // The record's name is never in the address.
  expect(page.url()).not.toContain('INV-2026-0012');
  await message.fill('I have a question (synthetic)');
  await expect(message).toHaveValue('I have a question (synthetic)');
});

test('left unticked, the message names only the page', async ({ page }) => {
  const help = await openInvoice(page);
  await help.getByRole('link', { name: 'Send a Message' }).click();
  const dialog = page.getByRole('dialog', { name: 'Contact Support' });
  await expect(dialog.getByLabel('Subject')).toHaveValue('Help with Receipts & Invoices', {
    timeout: 60_000,
  });
  await expect(dialog.getByLabel('Message')).not.toHaveValue(/Reference|INV-/);
});

test('a page without a record offers no reference', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/calculator/tax-bracket'));
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Help' })
    .click({ timeout: 60_000 });
  const help = page.getByTestId('help-dialog');
  await expect(help).toContainText('Calculators');
  await expect(help.getByRole('checkbox')).toHaveCount(0);
});

test('My Services starts a message about My Services', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/services'));
  await page.getByTestId('services-contact-support').click({ timeout: 60_000 });
  await expect(
    page.getByRole('dialog', { name: 'Contact Support' }).getByLabel('Subject'),
  ).toHaveValue('Help with My Services', { timeout: 60_000 });
});
