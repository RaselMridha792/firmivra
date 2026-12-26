import { expect, test } from '@playwright/test';

// FIR-70 H01: the public homepage header, navigation, hero and account buttons (bare host).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;

test.describe('Website H01: homepage header, navigation and hero', () => {
  test('shows the seven page links with Home as the current page', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(site('/'));
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    const names = [
      'Home',
      'Products',
      'Packages & Pricing',
      'About',
      'FAQ',
      'Contact Us',
      'Help & Support',
    ];
    for (const name of names)
      await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Home', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(nav.getByRole('link', { name: 'Packages & Pricing' })).toHaveAttribute(
      'href',
      '/pricing',
    );
    await expect(
      page.getByRole('banner').getByRole('link', { name: 'Firmivra home' }),
    ).toHaveAttribute('href', '/');
  });

  test('hero shows the headline, lead text and audience line', async ({ page }) => {
    await page.goto(site('/'));
    await expect(page).toHaveTitle(/Firmivra/);
    const hero = page.getByRole('region', { name: /Your firm/ });
    await expect(hero.getByRole('heading', { level: 1 })).toHaveText(
      'Your firm.Your workflow.Connected.',
    );
    await expect(hero).toContainText('A new vision for practice management.');
    await expect(hero).toContainText('and professional service companies.');
    await expect(
      hero.getByRole('img', { name: /laptop displaying the Firmivra dashboard/i }),
    ).toBeVisible();
    await expect(hero).toContainText('Built around the way firms work');
  });

  test('Log In opens firm sign-in; Sign Up and the trial open the firm application', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(site('/'));
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(nav.getByRole('link', { name: 'Log In' })).toHaveAttribute('href', /\/sign-in$/);
    await expect(nav.getByRole('link', { name: 'Sign Up' })).toHaveAttribute('href', /\/apply$/);
    await expect(nav.getByRole('link', { name: 'Start a 14-day free trial' })).toHaveAttribute(
      'href',
      /\/apply$/,
    );
    const heroTrial = page
      .getByRole('region', { name: /Your firm/ })
      .getByRole('link', { name: 'Start a 14-day free trial' });
    await expect(heroTrial).toHaveAttribute('href', /\/apply$/);

    // The trial button lands on the existing firm application.
    const href = await heroTrial.getAttribute('href');
    await page.goto(href!.replace(/:\d+\//, `:${port}/`));
    await expect(page).toHaveURL(/\/apply$/);
    await expect(page.getByText('Firm application').first()).toBeVisible({ timeout: 45_000 });
  });

  test('at 390 px the links fold into a menu button that opens and closes', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(site('/'));
    const toggle = page.getByRole('button', { name: 'Open navigation menu' });
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(nav).toBeHidden();
    await toggle.click();
    await expect(page.getByRole('button', { name: 'Close navigation menu' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(nav.getByRole('link', { name: 'FAQ' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(nav).toBeHidden();
  });

  test('the skip link moves focus to the main content', async ({ page }) => {
    await page.goto(site('/'));
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main')).toBeFocused();
  });
});
