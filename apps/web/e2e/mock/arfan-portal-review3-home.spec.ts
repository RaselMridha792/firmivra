// Client Portal Review 3 R01 and R02: the portal's Home is the client's dashboard. Needs Your
// Attention comes first, then the Invoices, Documents, Appointments and Messages cards, then the
// Intake Forms area; each attention line opens its exact item. Mock mode, as the mock client. Synthetic data.
import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('Home is the dashboard: Needs Your Attention first, then the cards', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/home'));
  const attention = page.getByTestId('home-attention');
  await expect(attention).toBeVisible({ timeout: 60_000 });
  await expect(attention.getByRole('heading', { name: 'Needs Your Attention' })).toBeVisible();
  for (const card of ['home-invoices', 'home-documents', 'home-appointments', 'home-intake']) {
    await expect(page.getByTestId(card)).toBeVisible();
  }
  // Attention comes before every card.
  const order = await page
    .getByTestId('portal-home')
    .locator('[data-testid^="home-"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(order[0]).toBe('home-attention');
});

test('on a desktop the cards sit two to a row, with Intake Forms in its own area below', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/home'));
  const intake = page.getByTestId('home-intake');
  const form = intake.getByRole('listitem').getByRole('link').first();
  await expect(form).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('home-messages')).toBeVisible();
  const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
  const [attention, invoices, documents, appointments, messages, forms] = await Promise.all(
    [
      'home-attention',
      'home-invoices',
      'home-documents',
      'home-appointments',
      'home-messages',
      'home-intake',
    ].map(box),
  );
  // Two columns: Invoices beside Documents, Appointments beside Messages.
  expect(documents!.y).toBe(invoices!.y);
  expect(documents!.x).toBeGreaterThan(invoices!.x + invoices!.width - 1);
  expect(messages!.y).toBe(appointments!.y);
  expect(messages!.x).toBe(documents!.x);
  // Needs Your Attention above them and Intake Forms below, each as wide as both columns.
  expect(attention!.y + attention!.height).toBeLessThanOrEqual(invoices!.y);
  expect(forms!.y).toBeGreaterThanOrEqual(messages!.y + messages!.height);
  expect(forms!.width).toBe(attention!.width);
  expect(forms!.width).toBeGreaterThan(invoices!.width * 2);
  // Each form line opens that form; the area's link opens the Intake Forms tab.
  await expect(intake.getByRole('link', { name: 'Go to Intake Forms' })).toHaveAttribute(
    'href',
    '/lvp/intake',
  );
  const href = await form.getAttribute('href');
  expect(href).toMatch(/^\/lvp\/intake\/[0-9a-f-]{36}$/);
  await form.click();
  await expect(page).toHaveURL(portal(href!), { timeout: 60_000 });
});

test('an attention line opens its exact item, and Back returns to Home', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/home'));
  const lines = page.getByTestId('home-attention').getByRole('link');
  await expect(lines.first()).toBeVisible({ timeout: 60_000 });
  const href = await lines.first().getAttribute('href');
  expect(href).toMatch(/^\/lvp\/(invoices|requests|intake|appointments|messages|documents)/);
  await lines.first().click();
  await expect(page).toHaveURL(portal(href!), { timeout: 60_000 });
  await page.goBack();
  await expect(page).toHaveURL(portal('/lvp/home'), { timeout: 60_000 });
});

test('Home has no sideways scroll at phone width', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal('/lvp/home'));
  await expect(page.getByTestId('home-attention')).toBeVisible({ timeout: 60_000 });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});
