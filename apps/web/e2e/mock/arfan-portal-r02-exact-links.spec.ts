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
  // An open request: its row has its own Upload (the page's Upload Documents is not in a row).
  const row = page
    .locator('li[id^="request-"]')
    .filter({ has: page.getByRole('button', { name: /^Upload/ }) })
    .first();
  await expect(row).toBeVisible({ timeout: 60_000 });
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

test('R02: an unknown request says it is not in the list any more', async ({ page }) => {
  await page.goto(portal('/lvp/documents?request=00000000-0000-4000-8000-000000000999'));
  await expect(
    page.getByRole('status').filter({ hasText: "isn't in your list any more" }),
  ).toBeVisible({ timeout: 60_000 });
});

test('R02: Business Show all is kept in the address, so Back returns to it', async ({ page }) => {
  // The mock's switch for more firm-shared files than Business's first five (mocks/documents.ts).
  await page.addInitScript(() =>
    sessionStorage.setItem('firmivra-mock:portal-documents', 'shared'),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/business'));
  const more = page.getByRole('button', { name: /^Show all \d+ documents$/ });
  await expect(page.getByRole('heading', { name: /Business Documents/ }).first()).toBeVisible({
    timeout: 60_000,
  });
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

test("R02: a link to a request inside a packet opens the packet's page", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  // The packet, and the standalone requests, as Documents lists them.
  await page.goto(portal('/lvp/documents'));
  const packetLink = page.getByTestId('packet-row').first().getByRole('link');
  await expect(packetLink).toBeVisible({ timeout: 60_000 });
  const packetHref = (await packetLink.getAttribute('href')) ?? '';
  expect(packetHref).toMatch(/^\/lvp\/requests\/[0-9a-f-]{36}$/);
  const standalone = await page
    .locator('li[id^="request-"]')
    .evaluateAll((rows) => rows.map((li) => li.id.replace('request-', '')));
  // Business Action Items lists every open request, a packet's items too: one of those.
  await page.goto(portal('/lvp/business'));
  const uploadNow = page.getByRole('link', { name: 'Upload Now' });
  await expect(uploadNow.first()).toBeVisible({ timeout: 60_000 });
  const ids = (
    await uploadNow.evaluateAll((links) => links.map((a) => a.getAttribute('href') ?? ''))
  ).map((href) => href.replace('/lvp/documents?request=', ''));
  const itemId = ids.find((id) => !standalone.includes(id));
  expect(itemId, 'an open request that belongs to a packet').toBeTruthy();

  await page.goto(portal(`/lvp/documents?request=${itemId}`));
  await expect(page).toHaveURL(portal(packetHref), { timeout: 60_000 });
  await expect(page.getByRole('status').filter({ hasText: "isn't in your list" })).toHaveCount(0);
});

test('R02: Upload Documents opens again while Documents is already open', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/documents?upload=1'));
  const dialog = page.getByRole('dialog', { name: 'Upload Documents' });
  const close = () =>
    dialog
      .getByRole('button', { name: /Cancel|Close/ })
      .first()
      .click();
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  await close();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/lvp\/documents$/);
  // Quick Links' Upload Documents only changes the address: the upload opens again, every time.
  const quick = page.getByRole('link', { name: /^Upload Documents/ }).first();
  await expect(quick).toHaveAttribute('href', '/lvp/documents?upload=1');
  for (let n = 0; n < 2; n += 1) {
    await quick.click();
    await expect(page).toHaveURL(/\/lvp\/documents\?upload=1$/);
    await expect(dialog).toBeVisible({ timeout: 60_000 });
    await close();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/lvp\/documents$/);
  }
});
