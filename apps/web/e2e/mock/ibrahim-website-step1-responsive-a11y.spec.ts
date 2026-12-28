import { expect, type Page, test } from '@playwright/test';

// FIR-70 H06: Homepage and Packages & Pricing from 1920 to 320 px; keyboard and
// screen-reader pass; page titles.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;

const PAGES = [
  { path: '/', title: 'Firmivra: your firm, your workflow, connected', h1: /Your firm/ },
  { path: '/pricing', title: 'Packages & Pricing | Firmivra', h1: /Packages & Pricing/ },
] as const;
const WIDTHS = [1920, 1440, 1165, 768, 390, 320] as const;

/** Everything a screen reader needs that the page can get wrong, collected in one pass. */
async function audit(page: Page) {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    const name = (el: Element) =>
      (
        el.getAttribute('aria-label') ??
        (el.getAttribute('aria-labelledby') ?? '')
          .split(' ')
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' ') ??
        ''
      ).trim() ||
      (el.textContent ?? '').trim() ||
      [...el.querySelectorAll('img[alt]')]
        .map((i) => i.getAttribute('alt'))
        .join(' ')
        .trim();

    const levels = [...document.querySelectorAll('h1, h2, h3, h4')]
      .filter(visible)
      .map((h) => Number(h.tagName[1]));
    const skips = levels.filter((l, i) => i > 0 && l > (levels[i - 1] ?? 1) + 1);
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      h1s: document.querySelectorAll('h1').length,
      headingSkips: skips.length,
      imagesWithoutAlt: [...document.querySelectorAll('img')].filter((i) => !i.hasAttribute('alt'))
        .length,
      unnamedControls: [...document.querySelectorAll('a[href], button')]
        .filter(visible)
        .filter((el) => !name(el))
        .map((el) => el.outerHTML.slice(0, 80)),
      landmarks: {
        banner: document.querySelectorAll('header').length,
        main: document.querySelectorAll('main').length,
        contentinfo: document.querySelectorAll('footer').length,
      },
      lang: document.documentElement.lang,
    };
  });
}

for (const { path, title, h1 } of PAGES) {
  test.describe(`Website H06: ${path}`, () => {
    for (const width of WIDTHS) {
      test(`at ${width} px: no sideways scroll, one h1, named controls`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(site(path));
        await expect(page).toHaveTitle(title);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(h1);
        if (path === '/pricing') {
          await expect(
            page.getByRole('list', { name: 'Packages' }).getByRole('heading', { level: 3 }),
          ).toHaveCount(6);
        }

        // The full header at 1440 and 1165 (the design keeps it at 1165), the menu button below.
        const nav = page.getByRole('navigation', { name: 'Main navigation' });
        if (width >= 1165) {
          await expect(nav.getByRole('link', { name: 'Help & Support' })).toBeVisible();
          await expect(nav.getByRole('link', { name: 'Start a 14-day free trial' })).toBeVisible();
          await expect(page.getByRole('button', { name: 'Open navigation menu' })).toBeHidden();
        } else {
          await expect(page.getByRole('button', { name: 'Open navigation menu' })).toBeVisible();
        }

        const result = await audit(page);
        expect(result.overflow, 'horizontal overflow in px').toBeLessThanOrEqual(0);
        expect(result.h1s).toBe(1);
        expect(result.headingSkips, 'heading levels skipped').toBe(0);
        expect(result.imagesWithoutAlt).toBe(0);
        expect(result.unnamedControls).toEqual([]);
        expect(result.landmarks).toEqual({ banner: 1, main: 1, contentinfo: 1 });
        expect(result.lang).toBe('en');
      });
    }

    test('keyboard: skip link, then the header in reading order, with a visible focus ring', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(site(path));
      await page.keyboard.press('Tab');
      await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
      const account = page.getByRole('navigation', { name: 'Account' });
      // Schedule Demo (H07) is a button that opens the demo request dialog.
      await page.keyboard.press('Tab');
      await expect(account.getByRole('button', { name: 'Schedule Demo' })).toBeFocused();
      for (const name of ['Log In', 'Sign Up']) {
        await page.keyboard.press('Tab');
        await expect(account.getByRole('link', { name })).toBeFocused();
      }
      await page.keyboard.press('Tab');
      await expect(
        page.getByRole('banner').getByRole('link', { name: 'Firmivra home' }),
      ).toBeFocused();
      const order = [
        'Home',
        'Products',
        'Packages & Pricing',
        'About',
        'FAQ',
        'Contact Us',
        'Help & Support',
        'Start a 14-day free trial',
      ];
      for (const name of order) {
        await page.keyboard.press('Tab');
        const focused = page
          .getByRole('navigation', { name: 'Main navigation' })
          .getByRole('link', { name, exact: true });
        await expect(focused).toBeFocused();
      }
      const outline = await page.evaluate(
        () => getComputedStyle(document.activeElement!).outlineStyle,
      );
      expect(outline).not.toBe('none');
    });
  });
}

test('keyboard at 390 px: the menu opens with Enter and its links are reachable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(site('/'));
  const toggle = page.getByRole('button', { name: 'Open navigation menu' });
  await toggle.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(
    page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Home', exact: true }),
  ).toBeFocused();
});

test('keyboard: Platform Vision and tool-stack controls work without a mouse', async ({ page }) => {
  await page.goto(site('/'));
  const leads = page.getByRole('button', { name: /Leads/ });
  await leads.focus();
  await page.keyboard.press('Enter');
  await expect(leads).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Space');
  await expect(leads).toHaveAttribute('aria-expanded', 'false');

  const tax = page.getByRole('tab', { name: 'Tax & Accounting' });
  await tax.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Professional Services' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});
