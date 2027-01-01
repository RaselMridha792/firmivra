import { expect, type Page, test } from '@playwright/test';

// Client Portal Review 3, R09: staff release a return's client copy. On the return's Documents,
// a filed return's file is released to the client (the one PDF they see in Tax Returns), or no
// longer shown; a staff-only file can't be. Mock mode (playwright.mock.config.ts) as the Owner,
// the mocks answering as the API does. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const season = String(new Date().getFullYear() - 1);

test.describe.configure({ timeout: 180_000 });

/** Opens the client's return for last season on Intake & Documents. */
async function openDocuments(page: Page) {
  await page.goto(app(`/tax-returns?year=${season}&q=Jamie%20Sample`));
  await page.getByTestId('return-link').first().click({ timeout: 60_000 });
  await page.getByRole('tab', { name: 'Intake & Documents' }).click({ timeout: 60_000 });
  await expect(page.getByTestId('return-documents')).toBeVisible();
}

/** Link Document: one of the client's files, as the return's Filed Return. */
async function linkFiled(page: Page, label: string) {
  await page.getByTestId('return-documents').getByRole('button', { name: 'Link Document' }).click();
  const dialog = page.getByTestId('link-doc-dialog');
  await dialog.getByLabel('Document').selectOption({ label });
  await dialog.getByLabel('Role in this return').selectOption({ label: 'Filed Return' });
  await page
    .getByRole('dialog', { name: 'Link Document' })
    .getByRole('button', { name: 'Link', exact: true })
    .click();
  await expect(page.getByText('Document linked.')).toBeVisible();
}

test('R09: a filed return file is released to the client, then no longer shown', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openDocuments(page);
  const docs = page.getByTestId('return-documents');
  const copy = docs.getByTestId('return-client-copy');
  await expect(copy).toContainText('No client copy released yet');

  await linkFiled(page, 'Tax_Return_2024.pdf (2024)');
  await linkFiled(page, 'Preparer_Worksheet.pdf (2025)');

  // A staff-only file can't be the client copy, and says why.
  const internal = docs.getByRole('listitem').filter({ hasText: 'Preparer_Worksheet.pdf' });
  await expect(
    internal.getByRole('button', { name: 'Release Preparer_Worksheet.pdf to the client' }),
  ).toBeDisabled();
  await expect(internal).toContainText("Staff only: share it in the client's Documents first");

  const shared = docs.getByRole('listitem').filter({ hasText: 'Tax_Return_2024.pdf' });
  await shared.getByRole('button', { name: 'Release Tax_Return_2024.pdf to the client' }).click();
  await expect(
    page.getByText('Tax_Return_2024.pdf is released: the client sees it in Tax Returns.'),
  ).toBeVisible();
  // Read again from the return: it names its client copy.
  await expect(copy).toContainText('The client sees Tax_Return_2024.pdf in Tax Returns.');
  await expect(shared).toContainText('Client Copy');
  await expect(shared.getByRole('button', { name: /^Release / })).toHaveCount(0);

  await copy.getByRole('button', { name: 'Stop Showing to Client' }).click();
  await expect(
    page.getByText('Tax_Return_2024.pdf no longer shows to the client in Tax Returns.'),
  ).toBeVisible();
  await expect(copy).toContainText('No client copy released yet');
  // Still linked to the return, and can be released again.
  await expect(
    shared.getByRole('button', { name: 'Release Tax_Return_2024.pdf to the client' }),
  ).toBeEnabled();
});

test('R09: the client copy line and actions fit a 390 px phone without sideways scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDocuments(page);
  await linkFiled(page, 'Tax_Return_2024.pdf (2024)');
  const docs = page.getByTestId('return-documents');
  await docs.getByRole('button', { name: 'Release Tax_Return_2024.pdf to the client' }).click();
  await expect(docs.getByTestId('return-client-copy')).toContainText(
    'The client sees Tax_Return_2024.pdf in Tax Returns.',
  );
  await expect(docs.getByRole('button', { name: 'Stop Showing to Client' })).toBeVisible();
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wide).toBeLessThanOrEqual(0);
});

test("R09: the client's upload for this return shows there, is linked and released", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openDocuments(page);
  const docs = page.getByTestId('return-documents');
  const uploads = docs.getByTestId('return-client-uploads');
  await expect(
    uploads.getByRole('heading', { name: 'Uploaded by the client for this return' }),
  ).toBeVisible();
  await uploads
    .getByRole('button', { name: 'Link Rental_Income_2025.xlsx to this return' })
    .click();
  // The dialog opens on that file.
  const dialog = page.getByRole('dialog', { name: 'Link Document' });
  await expect(dialog.getByLabel('Document').locator('option:checked')).toHaveText(
    'Rental_Income_2025.xlsx (2025)',
  );
  await dialog.getByLabel('Role in this return').selectOption({ label: 'Filed Return' });
  await dialog.getByRole('button', { name: 'Link', exact: true }).click();
  await expect(page.getByText('Document linked.')).toBeVisible();
  // It moved to the return's own documents, where it can be released.
  await expect(uploads).toHaveCount(0);
  await docs.getByRole('button', { name: 'Release Rental_Income_2025.xlsx to the client' }).click();
  await expect(docs.getByTestId('return-client-copy')).toContainText(
    'The client sees Rental_Income_2025.xlsx in Tax Returns.',
  );
});
