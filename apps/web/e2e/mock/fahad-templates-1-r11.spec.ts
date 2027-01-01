import { expect, test } from '@playwright/test';

// R3-R11, in mock mode: Import Template states its own limits apart from an attachment's, takes
// plain text as text (never as markup), and says how many unsafe parts it removed from HTML.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/templates`;
test.use({ viewport: { width: 1440, height: 1000 } });

const openImport = async (page: import('@playwright/test').Page) => {
  await page.goto(base);
  await page
    .getByRole('button', { name: /Import Template/ })
    .first()
    .click({ timeout: 60_000 });
  return page.getByRole('dialog');
};

test('R3-R11: the import dialog states its own limits', async ({ page }) => {
  const dialog = await openImport(page);
  await expect(dialog.getByTestId('import-limits')).toHaveText(
    'Import limits: a Word document up to 10 MB, or up to 200,000 characters of pasted HTML or text. The template it makes holds up to 50,000 characters. Attachments are separate: up to 10 files of up to 10 MB each, added in the editor.',
  );
  await expect(dialog.getByLabel('Content')).toHaveAttribute('maxlength', '200000');
  const help = page.getByRole('button', { name: 'About Importing a template', exact: true });
  await expect(help.first()).toHaveAccessibleDescription(/up to 200,000 characters/);
  await expect(help.first()).toHaveAccessibleDescription(/holds up to 50,000 characters/);
});

test('R3-R11: unsafe HTML is cleaned and counted; plain text stays text', async ({ page }) => {
  let dialog = await openImport(page);
  await dialog.getByLabel('Template name').fill('Fake import, HTML');
  await dialog
    .getByLabel('Content')
    .fill('<p>Hello</p><img src="x" onerror="alert(1)"><script>alert(1)</script>');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(
    page.getByText(/Fake import, HTML imported as a draft; \d+ unsafe part/),
  ).toBeVisible();

  dialog = await openImport(page);
  await dialog.getByLabel('Template name').fill('Fake import, text');
  await dialog.getByLabel('Format').selectOption('TEXT');
  await dialog.getByLabel('Content').fill('<b>not bold</b>');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Fake import, text imported as a draft.')).toBeVisible();
});
