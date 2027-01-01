import { expect, test, type Page } from '@playwright/test';

// Integrations Review 3 (R07, B02, O13): the Super Admin's Integration Requests, in mock mode:
// playwright.mock.config.ts runs NEXT_PUBLIC_API_MOCK=all, which signs the console in as Morgan
// Admin and serves the contract over mocks/admin-integration-requests.ts. Each test opens the page
// fresh, so the mock starts from its seed: five requests from four firms (Gusto NEW, Karbon In
// review, Canopy Planned, Ignition In development from a member who has left, Xero Available).
// Like the API, Under Review, Available and Declined tell the requester and the firm's Owner; the
// mock answers at once.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const admin = (path: string) => `http://admin.localhost:${port}${path}`;
const GUSTO = 'IR-01A1E79C';

const rows = (page: Page) => page.getByTestId('integration-requests').locator('tbody tr');
const open = async (page: Page, name: string) => {
  await page.getByRole('button', { name: `Review ${name}` }).click();
  const drawer = page.getByRole('dialog', { name: 'Integration Request' });
  await expect(drawer.getByTestId('request-facts')).toBeVisible();
  return drawer;
};

test('the list shows every firm’s requests, newest first, under its own Integrations section', async ({
  page,
}) => {
  await page.goto(admin('/integrations/requests'));
  await expect(page.getByRole('heading', { level: 1, name: 'Integration Requests' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Integrations sections' });
  await expect(nav.getByRole('link', { name: /Integration Requests/ })).toHaveAttribute(
    'aria-current',
    'page',
  );

  await expect(rows(page)).toHaveCount(5);
  await expect(rows(page).first()).toContainText(GUSTO);
  await expect(rows(page).first()).toContainText('Sample Tax Partners');
  await expect(rows(page).first()).toContainText('Gusto');
  await expect(rows(page).first()).toContainText('Riley Sample');
  await expect(rows(page).first()).toContainText('riley.sample@example.test');
  await expect(rows(page).first()).toContainText('New');
  await expect(rows(page).last()).toContainText('Xero');
  await expect(rows(page).last()).toContainText('Available');
  for (const heading of ['Reference', 'Firm', 'Tool', 'Requested by', 'Submitted', 'Status'])
    await expect(
      page.getByTestId('integration-requests').getByRole('columnheader', { name: heading }),
    ).toBeVisible();
});

test('filters by status, firm, tool and reference', async ({ page }) => {
  await page.goto(admin('/integrations/requests'));
  await expect(rows(page)).toHaveCount(5);

  await page
    .getByTestId('request-filters')
    .getByRole('combobox', { name: 'Status' })
    .selectOption('PLANNED');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Canopy');
  await page
    .getByTestId('request-filters')
    .getByRole('combobox', { name: 'Status' })
    .selectOption('');

  await page.getByRole('combobox', { name: 'Firm' }).selectOption({ label: 'Example CPA Studio' });
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Xero');
  await page.getByRole('button', { name: 'Clear Filters' }).click();
  await expect(rows(page)).toHaveCount(5);

  const search = page.getByRole('searchbox', { name: 'Search requests' });
  await search.fill(GUSTO);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Gusto');
  await search.fill('karb');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Karbon');
  await search.fill('Nothing like this');
  await expect(page.getByText('No requests match these filters.')).toBeVisible();
});

test('a request opens with every field; Under Review tells the firm', async ({ page }) => {
  await page.goto(admin('/integrations/requests'));
  const drawer = await open(page, `${GUSTO} Gusto`);
  const facts = drawer.getByTestId('request-facts');
  await expect(facts).toContainText(GUSTO);
  await expect(facts).toContainText('Sample Tax Partners');
  await expect(facts).toContainText('https://gusto.example.test');
  await expect(facts).toContainText('Payroll runs and employee records');
  await expect(facts).toContainText('We run payroll for most of our clients in it.');
  await expect(facts).toContainText('riley.sample@example.test');
  await expect(drawer.getByTestId('request-history')).toContainText(
    'Riley Sample sent the request',
  );

  const note = drawer.getByLabel('Internal note: never shown to the firm');
  await expect(note).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Save' })).toBeDisabled();

  await drawer.getByLabel('Status', { exact: true }).selectOption('REVIEWING');
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer.getByRole('status')).toContainText(
    `Saved ${GUSTO}: Under Review. Riley Sample and the firm's Owners and Admins get one in-app notice each shortly. Super Admins are notified.`,
  );
  const history = drawer.getByTestId('request-history');
  await expect(history).toContainText('Morgan Admin changed the status from New to Under Review');
  await expect(history.getByText(/was told: Under Review/)).toHaveCount(2);
  await expect(drawer.getByRole('button', { name: 'Save' })).toBeDisabled();
});

test('Available with an internal note tells the requester and the Owner once each', async ({
  page,
}) => {
  await page.goto(admin('/integrations/requests'));
  const drawer = await open(page, `${GUSTO} Gusto`);
  await drawer.getByLabel('Status', { exact: true }).selectOption('AVAILABLE');
  await drawer
    .getByLabel('Internal note: never shown to the firm')
    .fill('Built for the January release.');
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer.getByRole('status')).toContainText(
    `Saved ${GUSTO}: Available. Riley Sample and the firm's Owners and Admins get one in-app notice each shortly.`,
  );
  const history = drawer.getByTestId('request-history');
  await expect(history).toContainText('Riley Sample was told: Available (in-app notice)');
  await expect(history).toContainText('Morgan Admin updated the internal note');
  await expect(history).not.toContainText('Built for the January release.');
  await expect(history).toContainText('Olivia Owner was told: Available (in-app notice)');
  await expect(history.getByText(/was told/)).toHaveCount(2);

  await drawer.getByRole('button', { name: 'Close panel' }).click();
  await expect(rows(page).first()).toContainText('Available');
});

test('a requester who left the firm is not told, and the history says why', async ({ page }) => {
  await page.goto(admin('/integrations/requests'));
  const drawer = await open(page, 'IR-0199E4A7 Ignition');
  await drawer.getByLabel('Status', { exact: true }).selectOption('DECLINED');
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer.getByTestId('request-history')).toContainText(
    'No Unavailable notice sent to the requester: the requester is no longer an active member of the firm',
  );
});
