import { expect, test, type Page } from '@playwright/test';

// Bookkeeping Review 3 (Flow-N1 Open Draft, Flow-N10 draft report controls): a report in progress
// opens as a Firmivra draft. Staff add balanced adjustments (a debit and a credit between two of
// the client's categories, with a reason and optional evidence), attach supporting documents and
// recalculate; the draft shows the source totals next to the revised ones and never changes the
// ledger. Mock mode, as an Owner (mocks/bookkeeping.ts keeps the draft per report). Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const GREEN = '0199c0f0-b100-7000-8000-000000000001';
const shots = 'e2e/screenshots/nahid-bookkeeping-n1';
const STATEMENT = 'Fake_Bank_Statement_November.pdf';

const openDraft = async (page: Page) => {
  await page.goto(`${app}/bookkeeping/clients/${GREEN}?tab=reports`);
  const tab = page.getByTestId('reports-tab');
  await expect(tab).toBeVisible({ timeout: 60_000 });
  const row = tab
    .getByRole('row')
    .filter({ hasText: 'Profit & Loss' })
    .filter({ hasText: 'In Progress' })
    .first();
  await row.getByRole('button', { name: 'Open Draft' }).click();
  const draft = page.getByRole('dialog', { name: 'Profit & Loss: Draft' });
  await expect(draft.getByTestId('report-totals')).toContainText('Net income $9,080.00');
  return { draft, row };
};

test('Open Draft: a balanced adjustment with evidence revises the totals, and Remove undoes it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { draft, row } = await openDraft(page);
  await expect(draft.getByTestId('draft-scope')).toContainText("The client's ledger");
  await expect(draft.getByTestId('draft-sync')).toContainText('QuickBooks Online · Synced');
  await expect(draft.getByTestId('draft-compare')).toHaveCount(0);

  const add = draft.getByTestId('draft-add-adjustment');
  const button = add.getByRole('button', { name: 'Add Adjustment' });
  await expect(button).toBeDisabled();
  // Two different categories, an amount above zero and a reason.
  await add.getByLabel('Debit category').selectOption({ label: 'Sales Revenue' });
  await add.getByLabel('Credit category').selectOption({ label: 'Sales Revenue' });
  await expect(add.getByText('Choose two different categories.')).toBeVisible();
  await add.getByLabel('Credit category').selectOption({ label: 'Office Supplies' });
  await add.getByLabel('Amount ($)').fill('abc');
  await expect(add.getByText('Enter an amount above zero, for example 125.00.')).toBeVisible();
  await add.getByLabel('Amount ($)').fill('100');
  await expect(button).toBeDisabled();
  await add.getByLabel('Reason').fill('A supplier refund was booked as a sale.');
  await add.getByLabel('Evidence (optional)').selectOption({ label: STATEMENT });
  await button.click();
  await expect(page.getByText('Adjustment added.')).toBeVisible();

  const list = draft.getByTestId('draft-adjustments');
  await expect(list).toContainText('Debit Sales Revenue, credit Office Supplies · $100.00');
  await expect(list).toContainText('A supplier refund was booked as a sale.');
  await expect(list).toContainText(`Evidence: ${STATEMENT}`);
  // Source next to revised: income and expenses both go down by $100, net income stays.
  const compare = draft.getByTestId('draft-compare');
  await expect(compare.getByRole('row', { name: /^Income/ })).toContainText(
    '$12,500.00$12,400.00-$100.00',
  );
  await expect(compare.getByRole('row', { name: /^Expenses/ })).toContainText(
    '$3,420.00$3,320.00-$100.00',
  );
  await expect(compare.getByRole('row', { name: /^Net income/ })).toContainText('—');
  await expect(draft.getByTestId('report-totals')).toContainText('Net income $9,080.00');
  // The form is ready for the next one.
  await expect(add.getByLabel('Amount ($)')).toHaveValue('');

  // A supporting document, with what it shows.
  const attach = draft.getByTestId('draft-add-evidence');
  await expect(attach.getByRole('button', { name: 'Attach Document' })).toBeDisabled();
  await attach.getByLabel('Document').selectOption({ label: STATEMENT });
  await attach.getByLabel('What it shows (optional)').fill('The refund on Nov 14.');
  await attach.getByRole('button', { name: 'Attach Document' }).click();
  await expect(page.getByText('Document attached to the report.')).toBeVisible();
  const evidence = draft.getByTestId('draft-evidence');
  await expect(evidence).toContainText(STATEMENT);
  await expect(evidence).toContainText('The refund on Nov 14.');
  // The same file twice is refused.
  await attach.getByLabel('Document').selectOption({ label: STATEMENT });
  await attach.getByRole('button', { name: 'Attach Document' }).click();
  await expect(draft.getByRole('alert')).toHaveText(
    'That document is already attached to this report.',
  );
  await page.screenshot({ path: `${shots}/draft-adjusted-1440.png`, fullPage: true });

  // Recalculate works the draft out again; the adjustment stays.
  await draft.getByRole('button', { name: 'Recalculate' }).click();
  await expect(list).toContainText('Debit Sales Revenue, credit Office Supplies');

  // The draft is kept with the report.
  await draft.getByRole('button', { name: 'Cancel' }).click();
  await expect(draft).toHaveCount(0);
  await row.getByRole('button', { name: 'Open Draft' }).click();
  await expect(list).toContainText('Debit Sales Revenue, credit Office Supplies · $100.00');
  await expect(evidence).toContainText(STATEMENT);

  // Remove undoes each.
  await evidence.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('Document removed from the report.')).toBeVisible();
  await expect(draft.getByText('No supporting documents yet.')).toBeVisible();
  await list.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('Adjustment removed.')).toBeVisible();
  await expect(draft.getByText("No adjustments. The figures are the source's.")).toBeVisible();
  await expect(draft.getByTestId('draft-compare')).toHaveCount(0);
});

test('Open Draft at 390 px: the adjustment form and the comparison fit without sideways scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { draft } = await openDraft(page);
  const add = draft.getByTestId('draft-add-adjustment');
  await add.getByLabel('Debit category').selectOption({ label: 'Office Supplies' });
  await add.getByLabel('Credit category').selectOption({ label: 'Rent' });
  await add.getByLabel('Amount ($)').fill('250');
  await add.getByLabel('Reason').fill('Printer paper was coded to rent.');
  await add.getByRole('button', { name: 'Add Adjustment' }).click();
  await expect(draft.getByTestId('draft-compare')).toBeVisible();
  const box = page.locator('dialog[open]');
  expect(await box.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(1);
  await draft.getByTestId('draft-compare').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/draft-adjusted-390.png` });
});
