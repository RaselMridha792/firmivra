// Octavia's Bookkeeping Review 3 (issue #65, Rasel Dec 12). Flow-N13, the rest: the client's
// Bookkeeping workspace lists the outstanding document requests, the client summary's Missing
// documents card and the Documents tab's Missing Documents count open the same open requests.
// I01: a client's accounting software is usable in three steps (setup in Firmivra, this client's
// company authorized, ready to sync); Sync Now waits for all three. Mock mode, as an Owner.
// Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
/** The bookkeeping mock's clients: Green Leaf (QuickBooks), Turner (Xero), Davis (QuickBooks). */
const GREEN = '0199c0f0-b100-7000-8000-000000000001';
const TURNER = '0199c0f0-b100-7000-8000-000000000002';
const DAVIS = '0199c0f0-b100-7000-8000-000000000003';
const DAVIS_CLIENT = '0199c0f0-b050-7000-8000-000000000003';
/** Davis's bookkeeping service (its engagement), as the documents mock's requests name it. */
const DAVIS_SERVICE = '0199c0f0-b400-7000-8000-000000000003';
/** The clients mock's first client (its record page has the summary cards). */
const FIRST_CLIENT = '0199b6a1-0000-7000-8000-000000000001';

const workspace = async (page: Page, id: string) => {
  await page.goto(`${app}/bookkeeping/clients/${id}?tab=overview`);
  await expect(page.getByTestId('accounting-software')).toBeVisible({ timeout: 60_000 });
};

test('N13: the workspace lists what is outstanding and opens the same open requests', async ({
  page,
}) => {
  await workspace(page, DAVIS);
  const outstanding = page.getByTestId('outstanding-requests');
  await expect(outstanding.getByRole('listitem')).toHaveCount(3);
  await expect(outstanding).toContainText('Fake December bank statement');
  await expect(outstanding).toContainText('due Dec 20, 2026');
  await expect(
    outstanding.getByRole('listitem').filter({ hasText: 'Fake November loan statement' }),
  ).toContainText('sent back');

  await page.getByTestId('outstanding-requests-link').click();
  await expect(page).toHaveURL(
    new RegExp(
      `/clients/${DAVIS_CLIENT}/documents\\?requests=open&serviceId=${DAVIS_SERVICE}#document-requests$`,
    ),
  );
  const count = page.getByTestId('missing-documents-count');
  await expect(count).toContainText('3', { timeout: 60_000 });
  await expect(count).toHaveAttribute('aria-pressed', 'true');
  // Review 3 follow-up (Dec 17): the link narrows to the service it counted for.
  await expect(page.getByTestId('requests-open-only')).toContainText(
    'Showing 3 open requests (requested or sent back) for Bookkeeping',
  );

  // The count opens the open requests again after Show all.
  const requests = page.getByTestId('document-requests');
  await requests.getByRole('button', { name: 'Show all requests' }).click();
  await expect(count).toHaveAttribute('aria-pressed', 'false');
  await count.click();
  await expect(count).toHaveAttribute('aria-pressed', 'true');
  await expect(requests.getByTestId('requests-open-only')).toBeVisible();
});

test('N13: the client summary’s Missing documents card opens the open requests', async ({
  page,
}) => {
  await page.goto(`${app}/clients/${FIRST_CLIENT}`);
  const card = page.getByTestId('summary-documents');
  // The card is a link once the summary has loaded.
  await expect(card).toHaveAttribute('href', /\/documents\?requests=open/, { timeout: 60_000 });
  // The missing items by name, not only their number.
  await expect(card).toContainText(/[a-z]{3}.*(, | and )/i);
  await card.click();
  // The card adds its own way back (from=) to the scoped list.
  await expect(page).toHaveURL(/\/documents\?requests=open(&from=[^#]+)?#document-requests$/);
  await expect(page.getByTestId('missing-documents-count')).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 60_000 },
  );
});

test('I01: a client never shows Authorized while its software is not set up in Firmivra', async ({
  page,
}) => {
  await workspace(page, TURNER);
  const software = page.getByTestId('accounting-software');
  await expect(software).toContainText('Setup pending in Firmivra');
  await expect(page.getByTestId('software-step-setup')).toContainText('Developer setup pending');
  await expect(page.getByTestId('software-step-setup')).toContainText('Next: Firmivra');
  const company = page.getByTestId('software-step-company');
  await expect(company).toContainText("is on file, but it can't be used");
  await expect(company).not.toContainText('Authorized:');
  const sync = software.getByRole('button', { name: 'Sync Now' });
  await expect(sync).toBeDisabled();
  await expect(page.getByTestId('sync-reason')).toContainText('setup in Firmivra');
});

test('I01: with all three steps done, Sync Now runs', async ({ page }) => {
  await workspace(page, GREEN);
  for (const key of ['setup', 'company', 'sync']) {
    await expect(page.getByTestId(`software-step-${key}`)).toContainText(': done');
  }
  await expect(page.getByTestId('software-step-company')).toContainText('Authorized:');
  await expect(page.getByTestId('sync-reason')).toHaveCount(0);
  const sync = page.getByTestId('accounting-software').getByRole('button', { name: 'Sync Now' });
  await expect(sync).toBeEnabled();
  await sync.click();
  await expect(page.getByText('Sync requested.')).toBeVisible();
});
