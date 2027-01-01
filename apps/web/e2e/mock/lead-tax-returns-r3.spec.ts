import { expect, type Page, test } from '@playwright/test';

// Tax Returns Review 3 (lead, Dec 12): the season chart names its year (Missing 02), the side
// cards sit under the table below 1536 px (Missing 03), the queues stay in the address and the
// rows say what a return waits on (Missing 04), Back keeps the list as it was left (F03), filing
// is held while an error is open (F20/F25), a rejection is staff-only unless the client is told
// (Missing 07), Firm Sign says which return a request is for (F07), and Upload sits beside Request
// on a client's documents (F10). Mock mode as the Owner; synthetic data, nothing is sent or filed.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 180_000 });

test('Missing 02/03: Tax Season Progress names its year, and sits beside the table only from 1536 px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(app('/tax-returns'));
  const season = page.getByTestId('season-progress');
  const heading = season.getByRole('heading', { level: 2 });
  await expect(heading).toHaveText(/^Tax Season Progress \(Tax Year \d{4}\)$/, { timeout: 60_000 });
  const year = /\d{4}/.exec((await heading.textContent()) ?? '')![0];
  await expect(page.getByTestId('season-scope')).toContainText(
    `Returns for tax year ${year} only. The list shows every year`,
  );
  const table = page.getByRole('table', { name: 'Tax returns' });
  await expect(table).toBeVisible();
  await expect(season).toBeVisible();
  // Under the table at 1280 px, so the table has the page's width.
  // Polled: the first load can draw the table again, and for that moment it has no box.
  await expect
    .poll(async () => {
      const t = await table.boundingBox();
      const s = await season.boundingBox();
      return t !== null && s !== null && s.y >= t.y + t.height - 1;
    })
    .toBe(true);
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect
    .poll(async () => {
      const t = await table.boundingBox();
      const s = await season.boundingBox();
      return t !== null && s !== null && s.x >= t.x + t.width - 1;
    })
    .toBe(true);
  // A status in the chart counts that year: the list follows it there.
  await season.getByRole('button').first().click();
  await expect(page.getByTestId('tr-filters').getByLabel('Tax Year')).toHaveValue(year);
  await expect(page.getByTestId('season-scope')).toContainText(`tax year ${year}, as in the list`);
});

test('F03 + Missing 04: the queue, sort and page size stay in the address, and Back comes back to them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/tax-returns'));
  await page.getByTestId('queue-pill-review').click({ timeout: 60_000 });
  await expect(page).toHaveURL(/[?&]queue=review/);
  await page.getByRole('columnheader', { name: 'Due Date' }).getByRole('button').click();
  await expect(page).toHaveURL(/[?&]sort=due/);
  await page.getByRole('navigation', { name: 'Pagination' }).locator('select').selectOption('25');
  await expect(page).toHaveURL(/[?&]size=25/);
  const left = new URL(page.url()).searchParams;

  // Overview, then Full Review, then Back to Return and Back to Returns.
  await page.getByTestId('return-link').first().click();
  await expect(page.getByTestId('action-bar')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('tab', { name: 'Review' }).click();
  await page.getByRole('link', { name: 'Open Review, E-File & Filing Status' }).click({
    timeout: 60_000,
  });
  const actions = page.getByTestId('review-actions');
  await expect(actions).toBeVisible({ timeout: 60_000 });
  await actions.getByRole('link', { name: 'Back to Return' }).click();
  await expect(page.getByTestId('action-bar')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('action-bar').getByRole('link', { name: 'Back to Returns' }).click();

  await expect(page).toHaveURL(/\/tax-returns\?/, { timeout: 60_000 });
  const back = new URL(page.url()).searchParams;
  for (const key of ['queue', 'sort', 'size']) expect(back.get(key)).toBe(left.get(key));
  await expect(page.getByTestId('queue-pill-review')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('columnheader', { name: 'Due Date' })).toHaveAttribute(
    'aria-sort',
    /ascending|descending/,
  );
  await expect(page.getByRole('navigation', { name: 'Pagination' }).locator('select')).toHaveValue(
    '25',
  );
});

/** A Ready for Review return's Review tab; returns its client's name. */
async function openForReview(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/tax-returns'));
  await page
    .getByTestId('tr-filters')
    .getByLabel('Status', { exact: true })
    .selectOption('READY_FOR_REVIEW');
  const row = page.getByRole('row').nth(1);
  await expect(row).toContainText('Ready for Review', { timeout: 60_000 });
  const client = ((await row.getByTestId('return-link').textContent()) ?? '').trim();
  await row.getByTestId('return-link').click();
  await expect(page.getByTestId('return-workspace')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('tab', { name: 'Review' }).click();
  await expect(page.getByTestId('validation-issues')).toBeVisible();
  return client;
}

test('F20/F25: an open error holds the filing, names the error, and the list says the return waits on it', async ({
  page,
}) => {
  const client = await openForReview(page);
  await page
    .getByTestId('approvals')
    .getByRole('button', { name: 'Return to Preparer' })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: 'Return to Preparer' });
  await dialog.getByLabel('Review note for the preparer').fill('Schedule C to fix (fake)');
  await dialog.getByLabel('Raise a validation issue').check();
  const fields = dialog.getByTestId('issue-fields');
  await fields.getByLabel('Issue', { exact: true }).fill('Schedule C income is missing (fake)');
  await fields.getByLabel('Version (draft return)').selectOption({ index: 1 });
  await fields.getByLabel('Checklist line').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Return to Preparer', exact: true }).last().click();
  await expect(dialog).toBeHidden();

  await page.getByRole('link', { name: 'Open Review, E-File & Filing Status' }).click();
  const efile = page.getByTestId('efile');
  const hold = efile.getByTestId('filing-on-hold');
  await expect(hold).toContainText('Filing is on hold', { timeout: 60_000 });
  await expect(hold).toContainText('Open error: Schedule C income is missing (fake)');
  await expect(hold.getByRole('link', { name: 'Go to Validation Issues' })).toHaveAttribute(
    'href',
    '#validation-issues',
  );
  await expect(efile.getByRole('button', { name: 'Record Transmission' })).toBeDisabled();

  // The list (in the app: the mock keeps the issue until a full reload): this client's return
  // now waits on its open error.
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Tax Returns' })
    .click();
  // Back keeps the list as it was left (Ready for Review); the return is In Preparation now.
  const filters = page.getByTestId('tr-filters');
  await expect(filters.getByLabel('Status', { exact: true })).toHaveValue('READY_FOR_REVIEW', {
    timeout: 60_000,
  });
  await filters.getByLabel('Status', { exact: true }).selectOption('');
  await filters.getByLabel('Search returns').fill(client);
  const waiting = page.getByRole('row').filter({ hasText: client }).getByTestId('waiting-on');
  await expect(waiting.filter({ hasText: 'Open errors' }).first()).toBeVisible({
    timeout: 60_000,
  });
});

test('Missing 07: a rejection is staff-only by default: In Correction at once, nothing sent', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/tax-returns'));
  await page
    .getByTestId('tr-filters')
    .getByLabel('Status', { exact: true })
    .selectOption('TRANSMITTED');
  const first = page.getByRole('row').nth(1);
  await expect(first).toContainText('Transmitted', { timeout: 60_000 });
  const href = await first.getByTestId('return-link').getAttribute('href');
  const id = /\/tax-returns\/([0-9a-f-]{36})/.exec(href ?? '')![1];
  await first.getByRole('button', { name: /^Actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Change Status' }).click();
  await page.getByTestId('status-dialog').getByLabel('New status').selectOption('REJECTED');
  await page.getByRole('dialog').getByRole('button', { name: 'Continue' }).click();
  const dialog = page.getByTestId('reject-dialog');
  await dialog.getByLabel('Reject code').fill('IND-181-01');
  await dialog.getByLabel('Corrective action').fill('Add the missing schedule (fake)');
  await expect(dialog.getByRole('switch', { name: 'Notify client of rejection' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await expect(dialog.getByTestId('notify-rejection-note')).toContainText(
    'the client\u2019s portal shows In progress, and nothing is sent',
  );
  await page.getByRole('dialog').getByRole('button', { name: 'Record Rejection' }).click();
  await expect(
    page.getByText(
      'Rejection recorded (staff-only). Moved to In Correction; the client was not notified.',
    ),
  ).toBeVisible();
  await page
    .getByTestId('tr-filters')
    .getByLabel('Status', { exact: true })
    .selectOption('IN_CORRECTION');
  await expect(page.locator(`a[href*="/tax-returns/${id}"]`).first()).toBeVisible({
    timeout: 60_000,
  });
});

test('F07: Send for signature opens Firm Sign on the return: it says which return and names the request', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/tax-returns?status=IN_PREPARATION'));
  await page
    .getByRole('row')
    .filter({ hasText: 'Jamie Sample' })
    .getByTestId('return-link')
    .first()
    .click({ timeout: 60_000 });
  await page.getByRole('tab', { name: 'Review' }).click({ timeout: 60_000 });
  await page.getByRole('link', { name: 'Open Review, E-File & Filing Status' }).click({
    timeout: 60_000,
  });
  const line = page
    .getByTestId('signatures')
    .getByRole('listitem')
    .filter({ hasText: 'Not Sent' })
    .first();
  await line.getByRole('link', { name: 'Send for signature' }).click({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/firm-sign\/new\?/, { timeout: 60_000 });
  await expect(page.getByTestId('for-return')).toContainText("For Jamie Sample's", {
    timeout: 60_000,
  });
  await expect(page.getByTestId('for-return')).toContainText(
    'linked to its signature line when you create it',
  );
  await expect(page.getByLabel('Document name')).toHaveValue(/^\d{4} \S+ e-file signature$/);
});

test("F10: Upload Document sits beside Request a document on a client's Documents tab", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/clients'));
  // Clients Review 3 R09: a client with an open service (one with none is told to start one).
  const link = page.locator('main').getByRole('link', { name: 'Jamie Sample', exact: true });
  const href = await link.getAttribute('href', { timeout: 60_000 });
  const id = /\/clients\/([0-9a-f-]{36})/.exec(href ?? '')![1];
  await page.goto(app(`/clients/${id}/documents`));
  await expect(page.getByTestId('request-document-open')).toBeVisible({ timeout: 60_000 });
  const upload = page.getByTestId('client-upload-document');
  await expect(upload).toHaveText('Upload Document');
  await expect(upload).toHaveAttribute(
    'href',
    new RegExp(`^/documents/upload\\?clientId=${id}&from=`),
  );
});
