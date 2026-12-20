import { expect, type Page, test } from '@playwright/test';

// Tax Returns F31/F32 (Octavia's answer, Dec 16): the Owner, an Admin and a Tax Preparer may see a
// full SSN or EIN, one view at a time, each view logged by the API; every other role sees only the
// last 4. Show asks for one view, Hide masks it again, and so do 60 seconds; the number is never
// kept in the address or browser storage. Mock mode (the mocks answer as the API); the Staff tab
// signs in through sessionStorage `fv-mock-role` (lib/mock.ts). Synthetic numbers only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const jamie = '0199b6a1-0000-7000-8000-000000000001';
const acme = '0199b6a1-0000-7000-8000-000000000002';

test.describe.configure({ timeout: 120_000 });

/** Nothing of the full number in the address, localStorage or sessionStorage. */
async function expectNotKept(page: Page, digits: string) {
  expect(page.url()).not.toContain(digits);
  const stored = await page.evaluate(
    () => JSON.stringify({ ...window.localStorage }) + JSON.stringify({ ...window.sessionStorage }),
  );
  expect(stored).not.toContain(digits);
}

test("the Owner sees a client's full SSN on Show, and Hide masks it again", async ({ page }) => {
  await page.goto(app(`/clients/${jamie}`));
  await expect(page.getByTestId('page-title')).toHaveText('Jamie Sample', { timeout: 60_000 });
  const overview = page.getByTestId('client-overview');
  const ssn = overview.getByTestId('tax-id-ssn');
  await expect(ssn).toHaveText('•••-••-0001');

  await overview.getByRole('button', { name: 'Show full SSN' }).click();
  await expect(ssn).toHaveText('987-65-0001');
  await expectNotKept(page, '987650001');

  await overview.getByRole('button', { name: 'Hide full SSN' }).click();
  await expect(ssn).toHaveText('•••-••-0001');
  await expect(overview).not.toContainText('987-65-0001');
  await expect(overview.getByRole('button', { name: 'Show full SSN' })).toBeVisible();
});

test('a shown EIN is masked again after 60 seconds', async ({ page }) => {
  await page.clock.install();
  await page.goto(app(`/clients/${acme}`));
  await expect(page.getByTestId('page-title')).toHaveText('Acme Widgets LLC (fake)', {
    timeout: 60_000,
  });
  const overview = page.getByTestId('client-overview');
  const ein = overview.getByTestId('tax-id-ein');
  await overview.getByRole('button', { name: 'Show full EIN' }).click();
  await expect(ein).toHaveText('98-7650002');
  await page.clock.fastForward(61_000);
  await expect(ein).toHaveText('••-•••0002');
  await expect(overview.getByRole('button', { name: 'Show full EIN' })).toBeVisible();
});

test("the Owner sees a business return's own EIN on Show", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/tax-returns'));
  const filters = page.getByTestId('tr-filters');
  await filters.getByLabel('Client Type').selectOption('BUSINESS', { timeout: 60_000 });
  await filters.getByLabel('Status', { exact: true }).selectOption('IN_PREPARATION');
  await page.getByTestId('return-link').first().click();
  const card = page.getByTestId('business-identity');
  await expect(card).toBeVisible({ timeout: 60_000 });
  const ein = card.getByTestId('tax-id-ein');
  await expect(ein).toHaveText(/^••-•••\d{4}$/);
  const last4 = ((await ein.textContent()) ?? '').slice(-4);

  await card.getByRole('button', { name: 'Show full business EIN' }).click();
  await expect(ein).toHaveText(`98-765${last4}`);
  await card.getByRole('button', { name: 'Hide full business EIN' }).click();
  await expect(ein).toHaveText(`••-•••${last4}`);
});

test('Staff see only the last 4, with no Show', async ({ page }) => {
  await page.addInitScript(() => window.sessionStorage.setItem('fv-mock-role', 'STAFF'));
  // Jamie Sample is assigned to the mock's Staff member, so the record opens for them.
  await page.goto(app(`/clients/${jamie}`));
  await expect(page.getByTestId('page-title')).toHaveText('Jamie Sample', { timeout: 60_000 });
  const overview = page.getByTestId('client-overview');
  await expect(overview).toContainText('•••-••-0001');
  await expect(overview.getByRole('button', { name: /^Show full/ })).toHaveCount(0);
  await expect(overview.getByTestId('tax-id-ssn')).toHaveCount(0);
});
