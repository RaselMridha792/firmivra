import { expect, test, type Page } from '@playwright/test';

// Prelaunch-N1 (Services & Pricing #67): Firmivra's support phone and email show under the firm's
// contact on the published package page and on the unavailable one. The values come from the API
// (portal info; a Super Admin edits them in System Settings > General), never from the page.
// Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const LIVE = '0199c0e0-0f00-7000-8000-000000000021';
const HIDDEN = '0199c0e0-0f00-7000-8000-000000000022';

async function servePackages(page: Page) {
  await page.route('**/api/v1/portal/lvp/packages/**', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    if (id === LIVE)
      return route.fulfill({
        json: {
          id,
          state: 'LIVE',
          details: {
            name: 'Prelaunch Bundle (fake)',
            shortDescription: 'A sample package for the prelaunch contact.',
            category: 'Business Tax',
            packagePriceCents: 50_000,
            savingsCents: null,
            included: [{ name: 'Business tax return' }],
            notIncluded: [],
            addOns: [],
          },
        },
      });
    return route.fulfill({ json: { id, state: 'HIDDEN', details: null } });
  });
}

/** The platform contact from the mock portal info: the API's prelaunch phone, as a link, and the form. */
async function expectPlatformSupport(page: Page) {
  await expect(page.getByText('Firmivra support', { exact: true })).toBeVisible();
  const support = page.getByTestId('platform-contact');
  await expect(support.getByRole('link', { name: '(404) 555-0100' })).toHaveAttribute(
    'href',
    'tel:4045550100',
  );
  // Never the support email (Octavia, Dec 31): a form in its place.
  await expect(page.getByText('admin@firmivra.com')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Contact Firmivra Support' })).toBeVisible();
}

test('Prelaunch-N1: the published package page shows Firmivra support under the firm contact', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await servePackages(page);
  await page.goto(portal(`/lvp/packages/${LIVE}`));
  const view = page.getByTestId('package-link');
  await expect(view.getByRole('heading', { name: 'Prelaunch Bundle (fake)' })).toBeVisible({
    timeout: 60_000,
  });
  // The firm's own contact stays, first in the card.
  await expect(page.getByTestId('firm-contact')).toContainText('(770) 555-0134');
  await expectPlatformSupport(page);
});

test('Prelaunch-N1: the unavailable package page shows it too', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await servePackages(page);
  await page.goto(portal(`/lvp/packages/${HIDDEN}`));
  await expect(page.getByTestId('package-link-refused')).toContainText(
    'This Package Isn’t Available Online',
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('firm-contact')).toContainText('hello@lvp.example.test');
  await expectPlatformSupport(page);
});

test('Prelaunch-N1: the support form checks its fields and sends a support request', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await servePackages(page);
  await page.goto(portal(`/lvp/packages/${LIVE}`));
  await page.getByRole('button', { name: 'Contact Firmivra Support' }).click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog', { name: 'Contact Firmivra Support' });
  await dialog.getByRole('button', { name: 'Send Request' }).click();
  await expect(dialog.getByText('Enter your name')).toBeVisible();
  await expect(dialog.getByText('Choose a topic').last()).toBeVisible();
  await expect(dialog.getByText('Enter your question')).toBeVisible();
  for (const [width, height, label] of [
    [390, 844, '390'],
    [1440, 1000, 'desktop'],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `e2e/screenshots/support-form-${label}.png` });
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over).toBeLessThanOrEqual(0);
  }
  await dialog.getByLabel('Your name *').fill('Pat Visitor');
  await dialog.getByLabel('Your email *').fill('pat@example.test');
  await dialog.getByLabel('Topic *').selectOption({ label: 'Technical help' });
  await dialog.getByLabel('How can we help? *').fill('The page does not open on my phone (fake).');
  await dialog.getByRole('button', { name: 'Send Request' }).click();
  await expect(page.getByTestId('support-sent')).toContainText('Your request was sent.');
  await expect(dialog).toHaveCount(0);
  const kept = await page.evaluate(() => sessionStorage.getItem('fv-mock-inquiries'));
  expect(JSON.parse(kept!)).toEqual([
    expect.objectContaining({
      kind: 'SUPPORT',
      category: 'technical-help',
      email: 'pat@example.test',
      message: expect.stringMatching(
        /^The page does not open on my phone \(fake\)\.\n\nSent from a package page of /,
      ),
    }),
  ]);
});
