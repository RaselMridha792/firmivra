import { expect, test } from '@playwright/test';

// FIR-70 H14: Terms, Privacy and Refund from the website. Terms and Privacy are the existing legal
// pages on the firm workspace host; the Refund Policy joins them, as a draft until the final text.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;
const firm = (path: string) => `http://app.localhost:${port}${path}`;

test.describe('Website H14: legal pages', () => {
  test('the website footer links Terms, Privacy and Refund', async ({ page }) => {
    await page.goto(site('/'));
    const legal = page.getByRole('contentinfo').getByRole('navigation', { name: 'Legal' });
    await expect(legal.getByRole('link')).toHaveText([
      'Terms of Service',
      'Privacy Policy',
      'Refund Policy',
    ]);
    await expect(legal.getByRole('link', { name: 'Refund Policy' })).toHaveAttribute(
      'href',
      /\/refund$/,
    );
  });

  test('the Refund Policy is public, marked as a draft, with its six sections', async ({
    page,
  }) => {
    await page.goto(firm('/refund'));
    await expect(page).toHaveTitle(/Refund Policy/);
    await expect(page.getByRole('heading', { level: 1, name: 'Refund Policy' })).toBeVisible();
    await expect(page.getByText('Draft, not yet in effect')).toBeVisible();
    await expect(page.locator('main section[id]')).toHaveCount(6);
    await expect(
      page.getByRole('heading', { name: '2. First purchase refund window' }),
    ).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Legal' });
    await expect(nav.getByRole('link', { name: 'Refund Policy' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(nav.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute(
      'href',
      '/terms',
    );

    // Contact lines come from lib/company.ts.
    const contact = page.locator('#refund-inquiries');
    await expect(contact.getByRole('link', { name: 'admin@firmivra.com' })).toHaveAttribute(
      'href',
      'mailto:admin@firmivra.com',
    );
    await expect(contact).toContainText('1393 Duncan Lane, Unit 100, Auburn, GA 30011, USA');
    await expect(page.locator('main')).not.toContainText('PLACEHOLDER');

    await page
      .getByRole('navigation', { name: 'Contents' })
      .getByRole('link', { name: '4. Renewals and subscription cancellation' })
      .click();
    await expect(page).toHaveURL(/#renewals-and-cancellation$/);
  });

  test('Terms and Privacy link to the Refund Policy too', async ({ page }) => {
    await page.goto(firm('/terms'));
    await expect(
      page.getByRole('navigation', { name: 'Legal' }).getByRole('link', { name: 'Refund Policy' }),
    ).toHaveAttribute('href', '/refund');
  });
});
