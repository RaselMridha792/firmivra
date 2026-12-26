import { expect, test } from '@playwright/test';

// FIR-70 H10: the About page.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;

test.describe('Website H10: About', () => {
  test('opens from the header and shows the hero, introduction, wheel and story', async ({
    page,
  }) => {
    await page.goto(site('/'));
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'About' })
      .click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(page).toHaveTitle('About | Firmivra');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'A connected vision.Built around your firm.',
    );
    await expect(
      page.getByRole('heading', { name: 'An introduction. A more connected perspective.' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Different parts. One shared purpose.' }),
    ).toBeVisible();
    const story = page.getByRole('region', { name: 'Not another place to lose the thread.' });
    await expect(story.getByRole('heading', { level: 3 })).toHaveCount(5);
  });

  test('a puzzle piece opens its benefit and Escape closes it', async ({ page }) => {
    await page.goto(site('/about'));
    const piece = page.getByRole('button', { name: 'Documents' });
    await piece.click();
    await expect(piece).toHaveAttribute('aria-expanded', 'true');
    const benefit = page.getByRole('region', { name: 'Connected work benefit' });
    await expect(benefit.getByRole('heading', { name: 'Put documents in context' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(benefit).toBeHidden();
    await expect(piece).toBeFocused();
  });

  test('the wheel tabs follow the arrow keys and the panel link jumps to its story note', async ({
    page,
  }) => {
    await page.goto(site('/about'));
    await page.getByRole('link', { name: 'Explore what connects us' }).click();
    await expect(page).toHaveURL(/#core-vision$/);

    const purpose = page.getByRole('tab', { name: 'Purpose' });
    await expect(purpose).toHaveAttribute('aria-selected', 'true');
    const panel = page.getByRole('tabpanel');
    await expect(panel).toContainText('Make the work feel connected.');

    await purpose.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Clients' })).toBeFocused();
    await expect(panel).toContainText('Start with the relationship.');
    await page.keyboard.press('End');
    await expect(page.getByRole('tab', { name: 'Vision' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    await page.getByRole('tab', { name: 'Services' }).click();
    await panel.getByRole('link', { name: 'Explore who it is for' }).click();
    await expect(page).toHaveURL(/#audience$/);
    await expect(
      page.getByRole('heading', { name: 'Firms built on expertise and relationships.' }),
    ).toBeInViewport();
  });

  test('a story note opens its detail', async ({ page }) => {
    await page.goto(site('/about'));
    const detail = page.getByText('It is not a consumer tax-preparation service.');
    await expect(detail).toBeHidden();
    await page.getByText('A firm-centered perspective').click();
    await expect(detail).toBeVisible();
  });

  test('the links go to Products, Pricing and the homepage', async ({ page }) => {
    await page.goto(site('/about'));
    await page.getByRole('link', { name: 'Explore the products' }).click();
    await expect(page).toHaveURL(/\/products$/);
    await page.goto(site('/about'));
    await page.getByRole('link', { name: 'View Plans & Pricing' }).click();
    await expect(page).toHaveURL(/\/pricing$/);
    await page.goto(site('/about'));
    await page.getByRole('link', { name: 'Return to the homepage' }).click();
    await expect(page).toHaveURL(site('/'));
  });

  test('at 390 px nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(site('/about'));
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
