import { expect, test } from '@playwright/test';

// Templates M19 and M20: a workspace starts a checklist from one of the firm's Task templates; using
// a template on a channel that is not connected links to Integrations. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}`;

test('a workspace starts a checklist from a Task template', async ({ page }) => {
  await page.goto(`${base}/workspaces/0199b6a2-0000-7000-8000-000000000002`);
  await page
    .getByTestId('workspace-tasks')
    .getByRole('button', { name: /Use a Template/ })
    .click({ timeout: 60_000 });
  await expect(page.getByRole('dialog')).toContainText('from a Task template');
});

test('M20: Use of an email template says when Email is not connected, and where to connect it', async ({
  page,
}) => {
  await page.goto(
    `${base}/communications/new?channel=EMAIL&template=0199d2b0-6c00-7000-8000-000000000001&mockState=email-off`,
  );
  const note = page.getByTestId('channel-notice');
  await expect(note).toContainText('Email is not connected', { timeout: 60_000 });
  await expect(note.getByRole('link', { name: 'Connect Email in Integrations' })).toHaveAttribute(
    'href',
    /^\/integrations\?from=/,
  );
});
