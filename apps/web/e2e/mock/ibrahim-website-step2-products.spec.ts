import { expect, test } from '@playwright/test';

// FIR-70 H09: the Products page.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;

test.describe('Website H09: Products', () => {
  test('opens from the header and shows the workspace and the five standalone products', async ({
    page,
  }) => {
    await page.goto(site('/'));
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Products' })
      .click();
    await expect(page).toHaveURL(/\/products$/);
    await expect(page).toHaveTitle('Products | Firmivra');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Products');
    await expect(
      page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link', { name: 'Products' }),
    ).toHaveAttribute('aria-current', 'page');

    await expect(page.getByRole('heading', { name: 'Firm Workspace', level: 3 })).toBeVisible();
    const standalone = page.getByRole('region', { name: 'Stand Alone Products' });
    // Each heading is the product's logo; its accessible name is the product name.
    const names = ['Firm Sign', 'Firm CRM', 'Firm Meet', 'Firm Voice', 'Firm Forms'];
    const headings = standalone.getByRole('heading', { level: 3 });
    await expect(headings).toHaveCount(5);
    for (const [i, name] of names.entries())
      await expect(headings.nth(i)).toHaveAccessibleName(name);
    await expect(standalone).toContainText('Signing, made personal.');
    await expect(
      standalone.getByRole('list', { name: 'Firm CRM flow' }).getByRole('listitem'),
    ).toHaveCount(6);
  });

  test('the product bar jumps to each product and the workspace links to the packages', async ({
    page,
  }) => {
    await page.goto(site('/products'));
    const bar = page.getByRole('navigation', { name: 'Products on this page' });
    await bar.getByRole('link', { name: 'Firm Voice' }).click();
    await expect(page).toHaveURL(/#firmvoice$/);
    await expect(page.getByText('Keep the conversation going.')).toBeInViewport();

    await page.getByRole('link', { name: 'View Workspace Packages' }).click();
    await expect(page).toHaveURL(/\/pricing#packages$/);
    await expect(
      page.getByRole('heading', { name: 'Choose the right fit for your firm.' }),
    ).toBeVisible();
  });

  test('Back to Packages & Pricing returns to the pricing page', async ({ page }) => {
    await page.goto(site('/products'));
    await page.getByRole('link', { name: 'Back to Packages & Pricing' }).click();
    await expect(page).toHaveURL(/\/pricing$/);
  });

  test('at 390 px nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(site('/products'));
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
