import { expect, test } from '@playwright/test';

// Clients Review 3 R17: status and Archive are separate. Mark Inactive changes the status only,
// and the client stays in the list. Archive says what it keeps and what stops until Restore, and
// Restore brings the client back. Mock mode as the Owner; Jamie Sample is mock client 1, synthetic
// data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const JAMIE = '0199b6a1-0000-7000-8000-000000000001';
const shots = 'e2e/screenshots/nahid-clients-r17';

test.describe.configure({ timeout: 180_000 });

test('R17: Mark Inactive is a status only; Archive says what stops until Restore', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app(`/clients/${JAMIE}`));
  await expect(page.getByTestId('client-overview')).toBeVisible({ timeout: 60_000 });

  // Mark Inactive: only the status changes; services and plans stay.
  await page.getByRole('button', { name: /Set status/ }).click();
  await page.getByRole('menuitem', { name: 'Mark Inactive' }).click();
  const status = page.getByRole('dialog');
  await expect(status).toContainText("Only the client's status changes");
  await expect(status).toContainText('Archive is a separate action');
  await status.getByRole('button', { name: 'Mark Inactive' }).click();
  await expect(status).toBeHidden();
  await expect(page.getByRole('button', { name: 'Archive client' })).toBeVisible();

  // Archive: what stays, and what stops until Restore.
  await page.getByRole('button', { name: 'Archive client' }).click();
  const archive = page.getByRole('dialog', { name: 'Archive Jamie Sample?' });
  await expect(archive.getByTestId('archive-effects')).toContainText(
    'their services, files and contact choices stay as they are',
  );
  await expect(archive).toContainText(
    'no service, message or invoice can be added for them, automations send them nothing',
  );
  await expect(archive).toContainText('Restore brings them back with the status they had.');
  // The lead's Dec 27 answer: archiving keeps the portal sign-in and the client's own files.
  await expect(archive.getByTestId('archive-portal')).toHaveText(
    'They can still sign in to the client portal and see their own files.',
  );
  await page.screenshot({ path: `${shots}/archive-dialog.png` });
  await archive.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(archive).toBeHidden();

  // Archived: Restore is offered; restoring brings the client back.
  const restore = page.getByRole('button', { name: 'Restore client' });
  await expect(restore).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: `${shots}/archived.png` });
  await restore.click();
  await expect(page.getByRole('button', { name: 'Archive client' })).toBeVisible({
    timeout: 60_000,
  });
});
