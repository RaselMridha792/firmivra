import { expect, test } from '@playwright/test';

// Templates M14: the firm's shared templates where advisory staff work on a client. The client's
// page has Use a Template: a checklist from a Task template (only one set up under Structure can
// start one; the rest say what to do), a follow-up message (New Message on this client) and a
// document request (the Documents tab, whose Request Document fills its instructions from a
// Document Request template). Schedule Meeting's Client Instructions takes an agenda from an
// Appointment template. In mock mode as the Owner. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const clientId = '0199c0f1-a200-7000-8000-000000000001';
// The advisory client's firm client (Clients' own record): New Message is to them.
const firmClientId = '0199c0f1-a220-7000-8000-000000000001';
const marcus = `http://app.localhost:${port}/business-advisory/clients/${clientId}`;
test.use({ viewport: { width: 1536, height: 1200 } });

async function openMenu(page: import('@playwright/test').Page) {
  await page.goto(marcus);
  const menu = page.getByRole('button', { name: 'Use a Template' });
  await expect(menu).toBeEnabled({ timeout: 60_000 });
  await expect(page.getByTestId('client-card')).toBeVisible();
  await menu.click();
}

test('M14: a checklist from a Task template, and what to do when none is set up', async ({
  page,
}) => {
  await openMenu(page);
  await page.getByRole('menuitem', { name: /Onboarding or Meeting Checklist/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Start a Checklist' });
  const list = dialog.getByTestId('advisory-checklists');
  await expect(list).toContainText('No Task template is ready yet');
  // The firm's Task template that names no task template is listed apart, with what to do.
  await expect(dialog.getByTestId('advisory-checklists-unlinked')).toContainText(
    'Standard Client Follow-Up Task Checklist',
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
});

test('M14: a follow-up message opens New Message on this client, with Back to the advisory client', async ({
  page,
}) => {
  await openMenu(page);
  await page.getByRole('menuitem', { name: /Follow-Up Message/ }).click();
  await expect(page).toHaveURL(new RegExp(`/messages/new\\?clientId=${firmClientId}`));
  expect(new URL(page.url()).searchParams.get('from')).toContain(
    `/business-advisory/clients/${clientId}`,
  );
  // Its composer offers the firm's shared message templates.
  await expect(page.getByRole('combobox', { name: 'Message Template' })).toBeVisible({
    timeout: 60_000,
  });
});

test('M14: a document request fills its instructions from a Document Request template', async ({
  page,
}) => {
  await openMenu(page);
  await page.getByRole('menuitem', { name: /Document Request/ }).click();
  await expect(page).toHaveURL(new RegExp(`/business-advisory/clients/${clientId}/documents`));
  const docs = page.getByTestId('tab-documents');
  await docs.getByRole('button', { name: 'Request Document' }).click();
  const dialog = page.getByTestId('request-document');
  await dialog
    .locator('[data-testid="use-template"][data-target="Instructions for the client"]')
    .click();
  const picker = page.getByTestId('template-picker');
  await picker
    .getByTestId('template-list')
    .locator('li')
    .first()
    .getByRole('button', { name: /^Use / })
    .click();
  await page.getByRole('button', { name: 'Use these words' }).click();
  await expect(dialog.getByLabel('Instructions for the client')).not.toHaveValue('');
  await expect(dialog.getByTestId('request-template-note')).toBeVisible();
  // Editing the words keeps them, and the template is no longer named.
  await dialog
    .getByLabel('Instructions for the client')
    .fill('Fake: upload last year’s balance sheet.');
  await expect(dialog.getByTestId('request-template-note')).toHaveCount(0);
});
