import { expect, test } from '@playwright/test';

// Services & Pricing live check (Dec 16, lead): on dev, a Staff member's Active services list once
// answered a momentary server error and stayed on "Something went wrong on our side" until Try
// again, although the same list loaded at once a moment later. A read is now tried once more after
// the API's 503 SERVICE_BUSY (or a gateway's 502/503/504). Mock data is synthetic.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
test.use({ viewport: { width: 1165, height: 900 } });

test('Services list as Staff: one busy answer is tried again and the list shows', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.sessionStorage.setItem('fv-mock-role', 'STAFF');
    // The list's first call answers 503 SERVICE_BUSY; the next answers as usual.
    window.sessionStorage.setItem('fv-mock-fail', 'servicesPricing.services@busy');
  });
  await page.goto(app('/services-pricing'));
  await expect(page.locator('main tbody tr').first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Something went wrong on our side')).toHaveCount(0);
  await expect(page.getByTestId('page-error')).toHaveCount(0);
});

test('Services list: an error that is the API’s answer still shows at once, with Try again', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.sessionStorage.setItem('fv-mock-role', 'STAFF');
    window.sessionStorage.setItem('fv-mock-fail', 'servicesPricing.services');
  });
  await page.goto(app('/services-pricing'));
  const error = page.getByTestId('page-error');
  await expect(error).toContainText('Something went wrong on our side', { timeout: 60_000 });
  await expect(error.getByRole('button', { name: 'Try again' })).toBeVisible();
});
