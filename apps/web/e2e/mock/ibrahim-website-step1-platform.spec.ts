import { expect, test } from '@playwright/test';

// FIR-70 H02: The Platform (8 tiles), Built around people and the audience tags.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;

test.describe('Website H02: The Platform, Built around people, audience tags', () => {
  test('The Platform shows the eight capability tiles in order', async ({ page }) => {
    await page.goto(site('/'));
    const section = page.getByRole('region', { name: /Every part of your firm/ });
    await expect(section).toContainText('The Platform');
    const tiles = section.getByRole('listitem');
    await expect(tiles).toHaveCount(8);
    await expect(section.getByRole('heading', { level: 3 })).toHaveText([
      'Clients & CRM',
      'Appointments',
      'Intake Forms',
      'Documents',
      'Billing & Signatures',
      'Tasks & Workflows',
      'Staff & Team',
      'Reporting & Follow-up',
    ]);
    await expect(tiles.first()).toContainText('Leads and client relationships');
    await expect(section).toContainText(
      'Module scope, availability and access depend on your selected plan and verified setup.',
    );
  });

  test('Built around people shows the photo and its two buttons', async ({ page }) => {
    await page.goto(site('/'));
    const band = page.getByRole('region', { name: /Your business\. Your vision\./ });
    await expect(band.getByRole('img', { name: /Two professionals/ })).toBeVisible();
    await expect(band).toContainText('Built around people');
    await expect(band.getByRole('link', { name: 'Explore Firmivra' })).toHaveAttribute(
      'href',
      '/about',
    );
    await expect(band.getByRole('link', { name: 'Start a 14-day free trial' })).toHaveAttribute(
      'href',
      /\/apply$/,
    );
  });

  test('the audience tags name who Firmivra is for', async ({ page }) => {
    await page.goto(site('/'));
    const audience = page.getByRole('region', { name: 'Who Firmivra is for' });
    await expect(audience).toContainText('Your expertise.');
    await expect(audience.getByRole('listitem')).toHaveText([
      'Professional-service businesses',
      'Tax professionals',
      'Accounting firms',
      'Bookkeeping firms',
    ]);
  });

  test('at 390 px the tiles stack in one column without horizontal scroll', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(site('/'));
    const tiles = page
      .getByRole('region', { name: /Every part of your firm/ })
      .getByRole('listitem');
    const first = await tiles.nth(0).boundingBox();
    const second = await tiles.nth(1).boundingBox();
    expect(second!.y).toBeGreaterThan(first!.y + first!.height - 1);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
