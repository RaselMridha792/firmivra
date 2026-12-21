import { expect, test } from '@playwright/test';

// Intake Forms Review 3, R2-19b/21: a client's request email carries a no-login secure link next
// to "Complete in My Client Portal". Signed out, the link opens only that form (opening sends
// nothing) and offers the portal instead; on the firm's record the link shows as on, with Turn off
// secure link. In mock mode (playwright.mock.config.ts; mocks/intake-link.ts and
// mocks/intake-forms.ts). Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const CLIENT_TOKEN = 'mock-client-link-token-'.padEnd(43, '0');
const form = (n: number) =>
  `http://app.localhost:${port}/intake-forms/0199c0d0-0a00-7000-8000-${String(n).padStart(12, '0')}`;

test("a client's emailed link opens the form signed out and offers the client portal", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal(`/lvp/form#token=${CLIENT_TOKEN}`));
  const screen = page.getByTestId('intake-link');
  await expect(screen).toContainText('Hi Jordan');
  // The token leaves the address once read; opening it submits nothing.
  await expect(page).toHaveURL(/\/lvp\/form$/);
  await expect(screen.getByTestId('intake-next')).toHaveText(/Continue/);
  const toPortal = screen.getByTestId('intake-link-portal');
  await expect(toPortal).toHaveText('Complete in My Client Portal');
  await expect(toPortal).toHaveAttribute('href', /^\/lvp\/intake\/[0-9a-f-]{36}$/);
  await screen.getByRole('button', { name: 'Save and Continue Later' }).click();
  await expect(
    screen.getByRole('status').filter({ hasText: 'Your answers are saved' }),
  ).toContainText('Open the link in your email again');
});

test("a lead's link does not offer a client portal", async ({ page }) => {
  await page.goto(portal(`/lvp/form#token=${'mock-intake-link-token-'.padEnd(43, '0')}`));
  await expect(page.getByTestId('intake-link')).toContainText('Hi Pat');
  await expect(page.getByTestId('intake-link-portal')).toHaveCount(0);
});

test("the firm's record shows the secure link and turns it off", async ({ page }) => {
  // Form 4 was sent by email and is still open.
  await page.goto(form(4));
  const card = page.getByTestId('rail-secure-link');
  await expect(card).toBeVisible();
  await expect(page.getByTestId('secure-link-state')).toContainText(
    'On: the emailed link opens this form without a sign-in until',
  );
  await card.getByRole('button', { name: 'Turn off secure link' }).click();
  await expect(page.getByText('Secure link turned off.')).toBeVisible();
  await expect(page.getByTestId('secure-link-state')).toContainText(
    'Off: the emailed link no longer opens this form',
  );
  await expect(card.getByRole('button', { name: 'Turn off secure link' })).toHaveCount(0);
  await expect(page.getByTestId('rail-history')).toContainText('Secure link turned off');
});

test('a submitted form has no secure link card', async ({ page }) => {
  await page.goto(form(3));
  await expect(page.getByTestId('rail-summary')).toBeVisible();
  await expect(page.getByTestId('rail-secure-link')).toHaveCount(0);
});
