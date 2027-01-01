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

/** The platform contact from the mock portal info: the API's prelaunch placeholders, as links. */
async function expectPlatformSupport(page: Page) {
  await expect(page.getByText('Firmivra support')).toBeVisible();
  const support = page.getByTestId('platform-contact');
  await expect(support.getByRole('link', { name: '(404) 555-0100' })).toHaveAttribute(
    'href',
    'tel:4045550100',
  );
  await expect(support.getByRole('link', { name: 'admin@firmivra.com' })).toHaveAttribute(
    'href',
    'mailto:admin@firmivra.com',
  );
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
