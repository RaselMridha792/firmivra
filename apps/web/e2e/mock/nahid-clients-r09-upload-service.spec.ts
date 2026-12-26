import { expect, test } from '@playwright/test';

// Clients Review 3 R09: every document belongs to a service, so the client's Documents tab checks
// before Upload. With no open service it says so and links to Enroll in a service; with one, Upload
// opens the upload page for this client. Mock mode as the Owner: Riley Example has no service,
// Jamie Sample has an active one. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const docs = (n: number) =>
  `http://app.localhost:${port}/clients/0199b6a1-0000-7000-8000-${String(n).padStart(12, '0')}/documents`;
const shots = 'e2e/screenshots/nahid-clients-r09';

test.describe.configure({ timeout: 180_000 });

test('R09: a client with no open service is told before Upload, with the way to start one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(docs(3));
  const notice = page.getByTestId('upload-needs-service');
  await expect(notice).toHaveText(
    'No open service, so nothing can be uploaded yet: every document belongs to a service. Enroll in a service first, then upload.',
    { timeout: 60_000 },
  );
  const upload = page.getByTestId('client-upload-document');
  await expect(upload).toBeDisabled();
  await expect(upload).toHaveAttribute('aria-describedby', 'upload-needs-service');
  await page.screenshot({ path: `${shots}/no-open-service.png` });
  await notice.getByRole('link', { name: 'Enroll in a service' }).click();
  await expect(page).toHaveURL(/\/clients\/0199b6a1-0000-7000-8000-000000000003\/services$/);
  await expect(page.getByTestId('enroll-service')).toBeVisible({ timeout: 60_000 });
});

test('R09: a client with an open service keeps Upload, and no notice', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(docs(1));
  const upload = page.getByTestId('client-upload-document');
  await expect(upload).toHaveAttribute('href', /\/documents\/upload\?clientId=/, {
    timeout: 60_000,
  });
  await expect(page.getByTestId('upload-needs-service')).toHaveCount(0);
});
