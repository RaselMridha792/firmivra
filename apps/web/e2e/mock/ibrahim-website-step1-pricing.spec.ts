import { expect, test } from '@playwright/test';

// FIR-70 H05: Packages & Pricing reads the six v72 plans from the plans API (mock).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;

test.describe('Website H05: Packages & Pricing', () => {
  test('lists the six plans from the API with price, users and what each adds', async ({
    page,
  }) => {
    await page.goto(site('/pricing'));
    await expect(page).toHaveTitle('Packages & Pricing | Firmivra');
    await expect(
      page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link', { name: 'Packages & Pricing' }),
    ).toHaveAttribute('aria-current', 'page');

    const plans = page.getByRole('list', { name: 'Packages' });
    await expect(plans.getByRole('heading', { level: 3 })).toHaveText([
      'SoloFirm',
      'SoloFirm Pro',
      'DuoFirm',
      'TeamFirm',
      'GrowFirm',
      'ScaleFirm',
    ]);
    const solo = plans
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: 'SoloFirm', exact: true }) });
    await expect(solo).toContainText('$59');
    await expect(solo).toContainText('/ month');
    await expect(solo).toContainText('1 user');
    await expect(solo).toContainText('Core features for your practice');
    await expect(solo).toContainText('CRM and client records');

    const team = plans
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: 'TeamFirm' }) });
    await expect(team).toContainText('$199');
    await expect(team).toContainText('5 included users');
    await expect(team).toContainText('Everything in DuoFirm, plus');
    await expect(team).toContainText('Extra users: $39 each / month beyond 5');
    // Only what TeamFirm adds, not SoloFirm's lines again.
    await expect(team).not.toContainText('CRM and client records');
  });

  test('every 14-day trial button opens the firm application', async ({ page }) => {
    await page.goto(site('/pricing'));
    const plans = page.getByRole('list', { name: 'Packages' });
    const trials = plans.getByRole('link', { name: /Start a 14-day free trial/ });
    await expect(trials).toHaveCount(6);
    for (const link of await trials.all()) await expect(link).toHaveAttribute('href', /\/apply$/);
    await expect(plans.getByRole('link', { name: /with GrowFirm/ })).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: /Packages & Pricing/ })
        .getByRole('link', { name: /Start a 14-day free trial/ }),
    ).toHaveAttribute('href', /\/apply$/);
  });

  test('with no plans published the section keeps its frame with a quiet note', async ({
    page,
  }) => {
    await page.goto(site('/pricing'));
    await page.evaluate(() => sessionStorage.setItem('fv-mock-empty', 'publicPlans'));
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Choose the right fit for your firm.' }),
    ).toBeVisible();
    await expect(page.getByText('No packages to show yet')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Packages' })).toHaveCount(0);
  });

  test('when the API fails the page says so and Try again loads the plans', async ({ page }) => {
    await page.goto(site('/pricing'));
    await page.evaluate(() => sessionStorage.setItem('fv-mock-fail', 'publicPlans.list'));
    await page.reload();
    await expect(page.getByText('Packages could not be loaded')).toBeVisible({ timeout: 15_000 });
    await page.evaluate(() => sessionStorage.removeItem('fv-mock-fail'));
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(
      page.getByRole('list', { name: 'Packages' }).getByRole('heading', { level: 3 }),
    ).toHaveCount(6);
  });
});
