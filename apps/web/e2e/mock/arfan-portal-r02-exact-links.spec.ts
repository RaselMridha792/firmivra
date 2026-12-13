import { expect, test } from '@playwright/test';

// Client Portal Review 3, R02: Home's items open the exact conversation or request, Send a
// Message opens a new message, and a request's link opens that request's upload. Mock mode,
// synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('R02: Home items name the exact conversation or request', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/home'));
  const attention = page.getByTestId('home-attention');
  await expect(attention).toBeVisible({ timeout: 60_000 });
  await expect(attention.getByText('Loading').first()).toHaveCount(0, { timeout: 60_000 });
  const hrefs = await attention
    .getByRole('link')
    .evaluateAll((links) => links.map((a) => a.getAttribute('href') ?? ''));
  for (const href of hrefs.filter((h) => h.startsWith('/lvp/messages'))) {
    expect(href).toMatch(/^\/lvp\/messages\?thread=[0-9a-f-]{36}$/);
  }
  for (const href of hrefs.filter((h) => h.startsWith('/lvp/documents'))) {
    expect(href).toMatch(/^\/lvp\/documents\?request=[0-9a-f-]{36}$/);
  }
});

test('R02: Send a Message opens a new message, and closing it leaves the list', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/messages?compose=1'));
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  await dialog
    .getByRole('button', { name: /Cancel|Close/ })
    .first()
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/lvp\/messages$/);
  await page.reload();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test("R02: a request's link opens that request's upload", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/documents'));
  const upload = page.getByRole('button', { name: /^Upload/ });
  await expect(upload.first()).toBeVisible({ timeout: 60_000 });
  const row = page.locator('li[id^="request-"]').first();
  if (!(await row.count())) test.skip(true, 'The mock has no open request.');
  const id = ((await row.getAttribute('id')) ?? '').replace('request-', '');
  await page.goto(portal(`/lvp/documents?request=${id}`));
  const dialog = page.getByRole('dialog', { name: 'Upload Documents' });
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  await dialog
    .getByRole('button', { name: /Cancel|Close/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/lvp\/documents$/);
});

test('R02: an unknown request says it is not waiting any more', async ({ page }) => {
  await page.goto(portal('/lvp/documents?request=00000000-0000-4000-8000-000000000999'));
  await expect(
    page.getByRole('status').filter({ hasText: "isn't waiting for a file any more" }),
  ).toBeVisible({ timeout: 60_000 });
});

test('R02: Business Show all is kept in the address, so Back returns to it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/business'));
  const more = page.getByRole('button', { name: /^Show all \d+ documents$/ });
  await expect(page.getByRole('heading', { name: /Business Documents/ }).first()).toBeVisible({
    timeout: 60_000,
  });
  if (!(await more.count())) test.skip(true, 'The mock has too few business files.');
  await more.click();
  await expect(page).toHaveURL(/[?&]ball=1/);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Show fewer' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Show fewer' }).click();
  await expect(page).not.toHaveURL(/ball=/);
});

test('R02: the Business upload buttons open the upload window', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/business'));
  const upload = page.getByRole('link', { name: 'Upload Document', exact: true });
  await expect(upload).toHaveAttribute('href', '/lvp/documents?upload=1', { timeout: 60_000 });
  for (const href of await page
    .getByRole('link', { name: 'Upload Now' })
    .evaluateAll((links) => links.map((a) => a.getAttribute('href') ?? ''))) {
    expect(href).toMatch(/^\/lvp\/documents\?request=[0-9a-f-]{36}$/);
  }
  await expect(page.getByRole('link', { name: /^Upload Documents/ })).toHaveAttribute(
    'href',
    '/lvp/documents?upload=1',
  );
  await upload.click();
  await expect(page.getByRole('dialog', { name: 'Upload Documents' })).toBeVisible({
    timeout: 60_000,
  });
});
