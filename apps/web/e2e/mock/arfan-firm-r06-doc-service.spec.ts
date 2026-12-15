import { expect, test } from '@playwright/test';
import { clientFixtures } from '../../src/mocks/clients';
import { documentFixtures } from '../../src/mocks/documents';

// Client Portal Review 3, R06: the firm's document tables name the service each file belongs to,
// on the Documents page and on a client's Documents tab, at desktop and phone widths. Mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const first = clientFixtures()[0]!;
const docs = documentFixtures().documents.filter((d) => d.clientId === first.id);
const w2 = docs.find((d) => d.fileName === 'W-2_2025.pdf')!;
// The newest upload, on page 1 of the Documents page.
const organizer = docs.find((d) => d.fileName === 'Tax_Organizer_2025.pdf')!;

test('R06: the Documents page shows each file service', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(app('/documents'));
  await page.selectOption('[data-testid="filter-client"]', { label: first.displayName });
  const table = page.getByTestId('documents-table');
  await expect(table.getByRole('columnheader', { name: 'Service' })).toBeVisible({
    timeout: 60_000,
  });
  const row = table.getByRole('row').filter({ hasText: organizer.fileName }).first();
  await expect(row).toContainText(organizer.service.title);

  await page.setViewportSize({ width: 390, height: 844 });
  const cards = page.getByTestId('documents-mobile-cards');
  await expect(cards).toContainText('Service');
  await expect(cards).toContainText(organizer.service.title);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("R06: a client's Documents tab shows each file service", async ({ page }) => {
  await page.route(`**/api/v1/business/clients/${first.id}`, (route) =>
    route.fulfill({ json: first }),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(app(`/clients/${first.id}/documents`));
  const table = page.getByTestId('client-documents-table');
  await expect(table.getByRole('columnheader', { name: 'Name / Service' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(table.getByRole('row').filter({ hasText: w2.fileName }).first()).toContainText(
    w2.service.title,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('documents-mobile-cards')).toContainText(w2.service.title);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
