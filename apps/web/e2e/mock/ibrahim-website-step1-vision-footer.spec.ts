import { expect, test } from '@playwright/test';

// FIR-70 H04: Platform Vision cards, How It Works, integrations grid, final CTA and footer.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;

test.describe('Website H04: Platform Vision, How It Works, integrations, CTA, footer', () => {
  test('a Platform Vision card opens its details and closes again', async ({ page }) => {
    await page.goto(site('/'));
    const vision = page.getByRole('region', { name: /Every part of your practice/ });
    const cards = vision.getByRole('list', { name: 'The planned connected workspace' });
    await expect(cards.getByRole('listitem')).toHaveCount(4);

    const leads = cards.getByRole('button', { name: /Leads/ });
    await expect(leads).toHaveAttribute('aria-expanded', 'false');
    await expect(vision.getByText('Record prospects, notes and status')).toBeHidden();
    await leads.click();
    await expect(leads).toHaveAttribute('aria-expanded', 'true');
    await expect(vision.getByText('Record prospects, notes and status')).toBeVisible();

    // Opening another card closes the first; Close details closes it.
    const team = cards.getByRole('button', { name: /Staff & team/ });
    await team.click();
    await expect(leads).toHaveAttribute('aria-expanded', 'false');
    await expect(vision.getByText('limited two-user controls for DuoFirm')).toBeVisible();
    await vision.getByRole('button', { name: 'Close details' }).click();
    await expect(team).toHaveAttribute('aria-expanded', 'false');
    await expect(team).toBeVisible();
  });

  test('How It Works links the three steps', async ({ page }) => {
    await page.goto(site('/'));
    const how = page.getByRole('region', { name: 'How It Works' });
    await expect(how.getByRole('link', { name: /Explore your fit/ })).toHaveAttribute(
      'href',
      '/products',
    );
    await expect(how.getByRole('link', { name: /Choose your package/ })).toHaveAttribute(
      'href',
      '/pricing',
    );
    await expect(how.getByRole('link', { name: /Create your workspace/ })).toHaveAttribute(
      'href',
      /\/apply$/,
    );
  });

  test('the integrations grid lists 14 examples marked not confirmed', async ({ page }) => {
    await page.goto(site('/'));
    const section = page.getByRole('region', { name: 'Explore the connections your firm needs' });
    const grid = section.getByRole('list', { name: 'Integration possibilities' });
    await expect(grid.getByRole('listitem')).toHaveCount(14);
    await expect(grid.getByRole('img', { name: 'Zapier logo' })).toBeVisible();
    await expect(section).toContainText('Connections and partnerships are not confirmed.');
    await expect(section).toContainText('not a confirmed live integration');
  });

  test('the final CTA and the footer link to the trial, pricing, sign-in and legal pages', async ({
    page,
  }) => {
    await page.goto(site('/'));
    const cta = page.getByRole('region', { name: /A clearer way to work/ });
    await expect(cta.getByRole('link', { name: 'Start a 14-day free trial' })).toHaveAttribute(
      'href',
      /\/apply$/,
    );
    await expect(cta.getByRole('link', { name: 'View Plans & Pricing' })).toHaveAttribute(
      'href',
      '/pricing',
    );

    const footer = page.getByRole('contentinfo');
    await expect(footer.getByRole('navigation', { name: 'Explore' }).getByRole('link')).toHaveText([
      'Home',
      'Features',
      'How It Works',
      'Packages & Pricing',
    ]);
    await expect(footer.getByRole('link', { name: 'Log In' })).toHaveAttribute(
      'href',
      /\/sign-in$/,
    );
    await expect(footer.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute(
      'href',
      /\/terms$/,
    );
    await expect(footer.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute(
      'href',
      /\/privacy$/,
    );
    await expect(footer).toContainText(`© ${new Date().getFullYear()} Firmivra`);

    // Features jumps to the Platform Vision on the homepage.
    await footer.getByRole('link', { name: 'Features' }).click();
    await expect(page).toHaveURL(/\/#features$/);
    await expect(
      page.getByRole('heading', { name: /Every part of your practice/ }),
    ).toBeInViewport();
  });
});
