import { expect, test, type Page } from '@playwright/test';

// Reports Review 3 R05: a shared report opens for whoever may see its data; one a person may not
// open is not in their list, and its address says why. Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;
const KEY = 'firmivra-mock:saved-reports';

interface Saved {
  id: string;
  name: string;
  category: string;
  dataSource: string;
  visibility: string;
  owner: { userId: string; name: string };
  canEdit: boolean;
  definition: Record<string, unknown>;
}

/** Saves a client report shared with Everyone, as its owner, and gives what the mock kept. */
async function saveShared(page: Page): Promise<Saved> {
  await page.goto(`${base}/new-clients-month`);
  await page.getByTestId('report-actions').getByRole('button', { name: 'Save Report' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Report name').fill('Team Clients');
  await dialog.getByLabel('Who can open it').selectOption('COMPANY');
  // A client report has no money or team data: no note about who can open it.
  await expect(dialog.getByTestId('restricted-share')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save Report' }).click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  const list = await page.evaluate((k) => window.sessionStorage.getItem(k) ?? '[]', KEY);
  return (JSON.parse(list) as Saved[]).find((r) => r.name === 'Team Clients')!;
}

test('Staff open the shared reports they may see; the others are not listed and say why (R05)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const mine = await saveShared(page);
  const owner = { userId: '0199c0f0-aaaa-7000-8000-000000000099', name: 'Sample Owner' };
  const shared = { ...mine, owner, canEdit: false };
  const money = {
    ...shared,
    id: '0199c0f0-c700-7000-8000-000000009001',
    name: 'Shared Revenue',
    category: 'FINANCIAL',
    dataSource: 'payments_received',
    definition: {
      ...mine.definition,
      category: 'FINANCIAL',
      dataSource: 'payments_received',
      columns: ['invoice', 'client', 'amount'],
      groupBy: null,
      sortBy: null,
    },
  };
  const secret = {
    ...shared,
    id: '0199c0f0-c700-7000-8000-000000009002',
    name: 'Owner Only',
    visibility: 'PRIVATE',
  };
  await page.evaluate(
    ([k, v]) => {
      window.sessionStorage.setItem(k!, v!);
      window.sessionStorage.setItem('fv-mock-role', 'STAFF');
    },
    [KEY, JSON.stringify([shared, money, secret])],
  );

  await page.goto(`${base}/library?tab=saved`);
  const table = page.getByRole('table', { name: 'Saved reports' });
  await expect(table).toContainText('Team Clients');
  await expect(table).not.toContainText('Shared Revenue');
  await expect(table).not.toContainText('Owner Only');
  await table.getByRole('link', { name: 'Team Clients' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Team Clients');
  await expect(page.getByTestId('report-table')).toBeVisible();

  await page.goto(`${base}/${money.id}`);
  await expect(page.getByTestId('report-error')).toContainText('your role cannot see');
  await expect(page.getByRole('button', { name: 'Try Again' })).toHaveCount(0);
  await page.goto(`${base}/${secret.id}`);
  await expect(page.getByTestId('report-error')).toContainText(
    'It was removed, or it is no longer shared with you.',
  );
});

test('Sharing a money report says who can open it (R05)', async ({ page }) => {
  await page.goto(`${base}/revenue-summary`);
  await page.getByTestId('report-actions').getByRole('button', { name: 'Save Report' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('restricted-share')).toHaveCount(0);
  await dialog.getByLabel('Who can open it').selectOption('COMPANY');
  await expect(dialog.getByTestId('restricted-share')).toContainText(
    'only Owners, Admins and roles that manage Reports can open it',
  );
});
