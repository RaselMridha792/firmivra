import { expect, test } from '@playwright/test';

// Business Advisory Review 3 BA-09 (Catalog coverage), in mock mode as the Owner
// (mocks/business-advisory.ts): Service Coverage checks the nine primary focus categories and the
// fourteen advisory offerings against Services & Pricing and adds the missing ones there; Add
// Advisory Client then offers all nine focus categories, and Additional Services stay apart from
// the primary focus.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test('BA-09: Service Coverage adds the missing categories and offerings; Add Client offers all nine', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/business-advisory/clients'));
  await page.getByRole('button', { name: 'Service Coverage' }).click({ timeout: 60_000 });
  const dialog = page.getByTestId('service-coverage');
  // The mock firm has six of the nine categories and four of the fourteen offerings.
  await expect(dialog.getByTestId('coverage-summary')).toContainText(
    '13 of 23 are not in Services & Pricing yet.',
    { timeout: 60_000 },
  );
  await expect(dialog.getByTestId('coverage-category-Branding & Website')).toContainText('Missing');
  await expect(dialog.getByTestId('coverage-category-Operations')).toContainText(
    'In Services & Pricing',
  );
  await expect(dialog.getByTestId('coverage-offering-Operational Efficiency')).toContainText(
    'Under Operations',
  );
  await expect(dialog.getByTestId('coverage-offering-EIN & Registration Support')).toContainText(
    'Goes under Business Formation',
  );
  await expect(dialog.getByRole('link', { name: 'Open Services & Pricing' })).toHaveAttribute(
    'href',
    '/services-pricing',
  );

  await page.getByRole('button', { name: 'Add 13 Missing to Services & Pricing' }).click();
  await expect(
    page.getByText('Added 3 categories and 10 services to Services & Pricing.'),
  ).toBeVisible();

  // Reopened: everything is there, and there is nothing left to add.
  await page.getByRole('button', { name: 'Service Coverage' }).click();
  await expect(dialog.getByTestId('coverage-summary')).toHaveText(
    'Every category and offering is in Services & Pricing.',
  );
  await expect(dialog.getByTestId('coverage-offering-Logo & Brand Identity')).toContainText(
    'Under Branding & Website',
  );
  await expect(page.getByRole('button', { name: /Missing to Services & Pricing/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  // Add Advisory Client: the nine focus categories, General Advisory once.
  await page.getByRole('button', { name: 'Add Advisory Client' }).click();
  const focus = page.getByLabel('Primary focus', { exact: true });
  for (const name of [
    'Business Formation',
    'Business Planning',
    'Branding & Website',
    'Funding Readiness',
    'Growth Strategy',
    'Operations',
    'Staffing',
    'Financial Analysis',
  ])
    await expect(focus.locator('option', { hasText: name })).toHaveCount(1);
  await expect(focus.locator('option', { hasText: 'General Advisory' })).toHaveCount(1);

  await focus.selectOption({ label: 'Branding & Website' });
  const primary = page.getByLabel('Primary service focus', { exact: false });
  await expect(primary.locator('option', { hasText: 'Logo & Brand Identity' })).toHaveCount(1);
  await expect(primary.locator('option', { hasText: 'Website & Digital Presence' })).toHaveCount(1);
  await expect(primary.locator('option', { hasText: 'Growth Strategy' })).toHaveCount(0);
  await primary.selectOption({ label: 'Logo & Brand Identity' });

  // Additional Services: every other service, never the primary focus.
  const additional = page.getByRole('group', { name: 'Additional services' });
  await expect(
    additional.getByRole('checkbox', { name: /Website & Digital Presence/ }),
  ).toBeVisible();
  await expect(
    additional.getByRole('checkbox', { name: /EIN & Registration Support/ }),
  ).toBeVisible();
  await expect(additional.getByRole('checkbox', { name: /Logo & Brand Identity/ })).toHaveCount(0);
});
