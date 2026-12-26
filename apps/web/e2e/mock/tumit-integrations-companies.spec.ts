import { expect, test, type Page } from '@playwright/test';
import {
  integrationCompaniesFixture,
  integrationManageFixture,
  MANAGE_INTEGRATION_ID,
} from '../../src/mocks/integrations-manage';
import { historyFixture, runFixture } from '../../src/mocks/integrations-manage-tabs';

// Integrations Review 3 (R06, P13): QuickBooks shows the firm's own company (this connection) and
// each client company (that client's own Bookkeeping connection, opened from its Bookkeeping),
// and every run in Sync History says it is the firm's own company's. Mock mode, as an Owner; the
// firm API is answered with synthetic contract fixtures. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/integrations/${MANAGE_INTEGRATION_ID}`;

async function serve(page: Page, empty = false) {
  await page.route('**/api/v1/business/integrations/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/v1/business/integrations', '');
    if (path === '/providers/quickbooks/companies')
      return route.fulfill({ json: integrationCompaniesFixture(empty) });
    const tail = path.replace(/^\/connections\/[^/]+/, '');
    if (tail === '/history') return route.fulfill({ json: historyFixture(url.searchParams) });
    if (tail.startsWith('/history/'))
      return route.fulfill({ json: runFixture(tail.split('/').pop() ?? '') });
    return route.fulfill({ json: integrationManageFixture() });
  });
}

test('R06: the Overview shows the firm’s own company and each client company apart', async ({
  page,
}) => {
  await serve(page);
  await page.goto(base);
  const panel = page.getByTestId('provider-companies');
  await expect(panel.getByRole('heading', { name: 'Companies', level: 2 })).toBeVisible({
    timeout: 60_000,
  });

  const firm = panel.getByTestId('firm-companies').getByRole('listitem');
  await expect(firm).toHaveCount(1);
  await expect(firm).toContainText('LVP Accounting & Taxes LLC');
  await expect(firm).toContainText('Live (Production) · This connection');
  await expect(panel).toContainText(
    "Sync Now and Sync History on this page update the firm's own books only.",
  );

  await expect(panel.getByRole('heading', { name: 'Client companies (2)' })).toBeVisible();
  const clients = panel.getByTestId('client-companies').getByRole('listitem');
  await expect(clients).toHaveCount(2);
  await expect(clients.first()).toContainText('Green Leaf Cafe LLC · •••• 4821');
  await expect(clients.first()).toContainText('Connected');
  await expect(clients.last()).toContainText('Turner Group Inc. · •••• 7310');
  await expect(clients.last()).toContainText('Pending setup');
  await expect(clients.last()).toContainText('Never synced');
  // Each client company opens its client's Bookkeeping, where it is connected and synced.
  await expect(clients.first().getByRole('link', { name: /Green Leaf Cafe/ })).toHaveAttribute(
    'href',
    '/bookkeeping/clients/66666666-6666-4666-8666-666666666661',
  );
  await expect(panel).toContainText(
    "Each client company syncs only into its own client's books, from that client's Bookkeeping.",
  );
});

test('R06: with no client company yet, the panel says where a client connects one', async ({
  page,
}) => {
  await serve(page, true);
  await page.goto(base);
  const panel = page.getByTestId('provider-companies');
  await expect(panel.getByRole('heading', { name: 'Client companies (0)' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(panel).toContainText(
    "No client company is connected. A client connects its own company from that client's Bookkeeping.",
  );
  await expect(panel.getByTestId('firm-companies').getByRole('listitem')).toHaveCount(1);
});

test('R06: every Sync History run says it updates the firm’s own company', async ({ page }) => {
  await serve(page);
  await page.goto(`${base}/sync-history`);
  const history = page.getByTestId('sync-history');
  await expect(history.getByRole('columnheader', { name: 'Company' })).toBeVisible({
    timeout: 60_000,
  });
  const rows = history.locator('tbody tr');
  await expect(rows.first()).toContainText("Firm's own company (LVP Accounting & Taxes LLC)");
  await rows.first().getByRole('button', { name: /^View/ }).click();
  const detail = page.getByTestId('run-detail');
  await expect(detail).toContainText('Company');
  await expect(detail).toContainText("Firm's own company (LVP Accounting & Taxes LLC)");
});
