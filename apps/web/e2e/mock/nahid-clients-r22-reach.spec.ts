import { expect, test } from '@playwright/test';

// Clients Review 3 R22: "Request a document" says apart where the request shows (the portal)
// and who gets its email notice (the client's main portal login, by address) before it is sent;
// the client's Activity lists their intake forms sent, submitted and completed next to their
// documents and requests, each opening the form record. Mock mode as the Owner; Jamie Sample is
// mock client 1 (an active main login), mock client 2 has none. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const JAMIE = '0199b6a1-0000-7000-8000-000000000001';
const SECOND = '0199b6a1-0000-7000-8000-000000000002';
const shots = 'e2e/screenshots/nahid-clients-r22';

test.describe.configure({ timeout: 180_000 });

test('R22: Request a document shows the portal place and the email recipient apart', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app(`/clients/${JAMIE}/documents`));
  await page.getByTestId('request-document-open').click({ timeout: 60_000 });
  const reach = page.getByTestId('request-reach');
  await expect(page.getByTestId('request-reach-portal')).toContainText(
    "On the client's Documents page, under Your Next Steps",
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('request-reach-email')).toHaveText(
    "Sent to jamie.sample@example.test, the client's main portal login, with the title and due date (not the instructions).",
  );
  await expect(reach).toContainText('Visible in portal');
  await expect(reach).toContainText('Email notification');
  await page.screenshot({ path: `${shots}/request-recipient.png` });

  // A client with no active main login: no email, said before sending.
  await page.goto(app(`/clients/${SECOND}/documents`));
  await page.getByTestId('request-document-open').click({ timeout: 60_000 });
  const form = page.getByTestId('request-document-form');
  const none = page.getByText('No active service. Open a service before requesting a document.');
  await expect(form.or(none)).toBeVisible({ timeout: 60_000 });
  if (await form.isVisible()) {
    await expect(page.getByTestId('request-reach-email')).toHaveText(
      'None: this client has no active main portal login, so no email is sent. The request waits in the portal.',
    );
    await page.screenshot({ path: `${shots}/request-no-login.png` });
  }
});

test('R22: intake forms sent, submitted and completed are on the Activity and open the form', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app(`/clients/${JAMIE}/activity`));
  const activity = page.getByTestId('client-activity');
  await expect(activity).toContainText('Client added', { timeout: 60_000 });
  const entries = activity.getByTestId('activity-entry');
  for (const what of ['Intake form sent', 'Intake form submitted', 'Intake form completed']) {
    await expect(entries.filter({ hasText: what }).first()).toBeVisible();
  }
  const done = entries.filter({ hasText: 'Intake form completed' }).first();
  const open = done.getByRole('link', { name: 'Open' });
  await expect(open).toHaveAttribute('href', /^\/intake-forms\/[0-9a-f-]{36}(\?|$)/);
  await page.screenshot({ path: `${shots}/activity-intake.png`, fullPage: true });

  await open.click();
  await expect(page).toHaveURL(/\/intake-forms\/[0-9a-f-]{36}(\?|$)/, { timeout: 60_000 });
  await expect(page.getByRole('heading').first()).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: `${shots}/opens-intake-form.png` });
});
