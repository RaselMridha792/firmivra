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
    const account = page.getByRole('navigation', { name: 'Account' });
    await expect(account.getByRole('link', { name: 'Log In' })).toHaveAttribute(
      'href',
      /\/sign-in$/,
    );
    await expect(account.getByRole('link', { name: 'Sign Up' })).toHaveAttribute(
      'href',
      /\/apply$/,
    );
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

  for (const width of [1920, 1440, 1280, 1165, 1150]) {
    test(`at ${width} px the menu is one line, apart from the logo and the trial button`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(site('/'));
      const nav = page.getByRole('navigation', { name: 'Main navigation' });
      const links = nav.getByRole('list').getByRole('link');
      await expect(links).toHaveCount(7);
      const boxes = await links.evaluateAll((all) =>
        all.map((a) => {
          const text = document.createRange();
          text.selectNodeContents(a);
          const { top, height, left, right } = a.getBoundingClientRect();
          return { top, height, left, right, lines: text.getClientRects().length };
        }),
      );
      expect(boxes.every((b) => b.lines === 1 && b.top === boxes[0]!.top)).toBe(true);
      const logo = (await page
        .getByRole('banner')
        .getByRole('link', { name: 'Firmivra home' })
        .boundingBox())!;
      const trial = (await nav
        .getByRole('link', { name: 'Start a 14-day free trial' })
        .boundingBox())!;
      expect(boxes[0]!.left).toBeGreaterThan(logo.x + logo.width);
      expect(boxes.at(-1)!.right).toBeLessThan(trial.x);
      expect(trial.x + trial.width).toBeLessThanOrEqual(width);
    });
  }

  test('scrolling hides the top bar and keeps the menu', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(site('/'));
    await expect(page.getByRole('link', { name: 'Log In' }).first()).toBeInViewport();
    await page.evaluate(() => window.scrollTo(0, 1200));
    await expect(
      page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Log In' }),
    ).not.toBeInViewport();
    await expect(
      page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link', { name: 'Products' }),
    ).toBeInViewport();
  });

  for (const width of [768, 390, 320]) {
    test(`at ${width} px Log In and Sign Up stay in the top bar, with no sideways scroll`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(site('/'));
      const account = page.getByRole('navigation', { name: 'Account' });
      await expect(account.getByRole('link', { name: 'Log In' })).toBeVisible();
      await expect(account.getByRole('link', { name: 'Sign Up' })).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
    });
  }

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
