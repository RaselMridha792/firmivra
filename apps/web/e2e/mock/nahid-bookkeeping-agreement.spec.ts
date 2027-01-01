// Bookkeeping Review 3 Flow-N5/N6 (issue #65): the client's service agreement on the bookkeeping
// workspace, read from Services & Pricing, and how the Terms' agreement went out. Green Leaf Café
// signed the firm-wide letter and version 1 of the bookkeeping agreement (version 2 is current),
// and has Terms in force with a signed copy; the second client has signed nothing and has no
// Terms. Mock mode, as an Owner. Synthetic data only.
import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const GREEN = '0199c0f0-b100-7000-8000-000000000001';
const SECOND = '0199c0f0-b100-7000-8000-000000000002';

test('Flow-N5/N6: the signed agreement and its delivery show on the workspace', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 1200 });
  await page.goto(`${app}/bookkeeping/clients/${GREEN}`);
  const card = page.getByTestId('service-agreement');
  await expect(card.getByTestId('agreement-row')).toHaveCount(2, { timeout: 60_000 });

  // This service's agreement first: signed, but an older version than the one in force.
  const [books, letter] = [
    card.getByTestId('agreement-row').nth(0),
    card.getByTestId('agreement-row').nth(1),
  ];
  await expect(books).toContainText('Bookkeeping Service Agreement');
  await expect(books).toContainText('Signed version 1; version 2 is current');
  await expect(books).toContainText('This service · version 2');
  await expect(books.getByTestId('agreement-signed-by')).toContainText('Maria Green (fake)');
  await expect(books.getByTestId('agreement-signed-by')).toContainText('Begin Online');
  await expect(letter).toContainText('Engagement Letter');
  await expect(letter).toContainText('Firm-wide');
  await expect(letter.getByTestId('agreement-signed-by')).toContainText('Client portal');

  // Delivery: Terms version 1 in force, prepared, sent and signed (an uploaded signed copy, so
  // there is no Viewed step).
  const delivery = card.getByTestId('agreement-delivery');
  await expect(delivery).toContainText('Terms version 1');
  await expect(delivery).toContainText('In force');
  for (const step of ['prepared', 'sent', 'signed'])
    await expect(delivery.getByTestId(`delivery-step-${step}`)).toContainText(': done');
  await expect(delivery.getByTestId('delivery-step-viewed')).toHaveCount(0);
  await card.screenshot({ path: 'e2e/screenshots/n56-agreement-signed.png' });

  // Engagement Documents opens the Terms on that tab.
  await card.getByRole('link', { name: 'Engagement Documents' }).click();
  await expect(page).toHaveURL(new RegExp(`/bookkeeping/clients/${GREEN}/terms\\?tab=documents`));
});

test('Flow-N5/N6: a client who signed nothing and has no Terms says so', async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 1200 });
  await page.goto(`${app}/bookkeeping/clients/${SECOND}`);
  const card = page.getByTestId('service-agreement');
  await expect(card.getByTestId('agreement-row')).toHaveCount(2, { timeout: 60_000 });
  for (const row of await card.getByTestId('agreement-row').all())
    await expect(row).toContainText('Not signed');
  await expect(card.getByTestId('agreement-signed-by')).toHaveCount(0);
  await expect(card.getByTestId('agreement-delivery')).toContainText(
    'No Terms yet, so no agreement has gone to the client.',
  );
  await card.screenshot({ path: 'e2e/screenshots/n56-agreement-unsigned.png' });
});
