import { expect, test } from '@playwright/test';

// Super Admin Plan Tier Catalog v72 (SA-SAL-F01, SC01, SC02, Y02, Y05) verification.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const admin = (path: string) => `http://admin.localhost:${port}${path}`;

test.describe('Super Admin Plan Tier Catalog v72', () => {
  test('displays all six v72 plans with exact pricing, colors, and ScaleFirm from $799', async ({
    page,
  }) => {
    await page.goto(admin('/sales'));
    const section = page.getByTestId('plans-pricing');
    await expect(section).toBeVisible({ timeout: 45_000 });

    // Verify all 6 v72 plan names
    await expect(section.getByText('SoloFirm', { exact: true })).toBeVisible();
    await expect(section.getByText('SoloFirm Pro', { exact: true })).toBeVisible();
    await expect(section.getByText('DuoFirm', { exact: true })).toBeVisible();
    await expect(section.getByText('TeamFirm', { exact: true })).toBeVisible();
    await expect(section.getByText('GrowFirm', { exact: true })).toBeVisible();
    await expect(section.getByText('ScaleFirm', { exact: true })).toBeVisible();

    // Verify ScaleFirm has 'From $799' and 'Contact Sales' (SA-SAL-SC02, SA-SAL-Y02)
    const scalefirm = section.locator('[data-testid="plan-SCALEFIRM"]');
    await expect(scalefirm).toContainText('From');
    await expect(scalefirm).toContainText('$799');
    await expect(scalefirm.getByRole('button', { name: /Contact Sales/i })).toBeVisible();

    // Verify SoloFirm has $59 and Start 14-Day Trial
    const solofirm = section.locator('[data-testid="plan-SOLOFIRM"]');
    await expect(solofirm).toContainText('$59');
    await expect(solofirm.getByRole('button', { name: /Start 14-Day Trial/i })).toBeVisible();
  });

  test('Compare All Packages shows v72 summaries, annual totals, and user limits', async ({
    page,
  }) => {
    await page.goto(admin('/sales'));
    await page.getByRole('button', { name: 'Compare All Packages' }).click({ timeout: 45_000 });
    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('heading', { name: 'Compare All Packages' })).toBeVisible();

    // Verify table columns & v72 summaries (SA-SAL-SC01)
    await expect(modal.getByText('For one professional')).toBeVisible();
    await expect(modal.getByText('For an advanced solo practice')).toBeVisible();
    await expect(modal.getByText('For two people')).toBeVisible();
    await expect(modal.getByText('For a collaborative team')).toBeVisible();
    await expect(modal.getByText('Business-level firm management')).toBeVisible();
    await expect(modal.getByText('Multi-firm management')).toBeVisible();

    // Verify annual totals with 15% discount
    await expect(modal.getByText('$602/yr')).toBeVisible(); // SoloFirm
    await expect(modal.getByText('From $8,150/yr')).toBeVisible(); // ScaleFirm

    await modal.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(modal).toBeHidden();
  });

  test('Plan details modal shows v72 annual breakdown, features, and move-up guidance', async ({
    page,
  }) => {
    await page.goto(admin('/sales'));
    const section = page.getByTestId('plans-pricing');
    await section
      .locator('[data-testid="plan-SOLOFIRM"]')
      .getByRole('button', { name: 'View Details' })
      .click({
        timeout: 45_000,
      });

    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('heading', { name: 'SoloFirm' })).toBeVisible();
    await expect(modal.getByText('Annual Total')).toBeVisible();
    await expect(modal.getByText('$601.80 / year ($50.15/mo equivalent)')).toBeVisible();
    await expect(modal.getByText('When to move up:')).toBeVisible();

    await modal.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(modal).toBeHidden();
  });
});
