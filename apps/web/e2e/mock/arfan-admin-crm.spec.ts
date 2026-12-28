import { expect, test } from '@playwright/test';

// Super Admin Leads & CRM (Q35) connected console UI verification.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const admin = (path: string) => `http://admin.localhost:${port}${path}`;

test.describe('Super Admin Leads & CRM UI', () => {
  test('navigation, journeys list, and step configuration', async ({ page }) => {
    await page.goto(admin('/crm'));
    await expect(page.getByTestId('admin-crm-screen')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('heading', { name: 'Leads & CRM' })).toBeVisible();

    // Verify tabs
    const tablist = page.getByRole('tablist', { name: 'CRM Navigation' });
    await expect(tablist.getByRole('tab')).toHaveText([
      'Nurture Journeys',
      'Demo Requests & Bookings',
      'Website Inquiries',
      'Lead Consent & Suppression',
    ]);

    // Journeys list visible
    await expect(page.getByTestId('crm-journeys-panel')).toBeVisible();
    await expect(page.getByText('New Accounting Lead Welcome Series')).toBeVisible();

    // Open Journey steps
    await page.getByRole('button', { name: 'Configure Steps' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('Journey Sequence Steps')).toBeVisible();
    await page.getByRole('button', { name: 'Close', exact: true }).click();

    // View Enrollments
    await page.getByRole('button', { name: 'Enrollments' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('Alex Morgan')).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
  });

  test('demos panel: lists requests and books a demo appointment', async ({ page }) => {
    await page.goto(admin('/crm?tab=demos'));
    await expect(page.getByTestId('crm-demos-panel')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText('Tax Return Workflow & E-Sign Demo')).toBeVisible();

    // Click Book Demo
    await page.getByRole('button', { name: 'Book Demo' }).first().click();
    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible();
    await modal
      .getByLabel('Video Meeting Link (HTTPS)')
      .fill('https://meet.google.com/test-demo-meet');
    await modal.getByTestId('submit-book-demo').click();
    await expect(modal).toBeHidden();

    // Verified scheduled badge
    await expect(page.getByText('SCHEDULED').first()).toBeVisible();
    await expect(page.getByText('Meeting Link').first()).toBeVisible();
  });

  test('consent panel: lookup and save consent & suppression with reason', async ({ page }) => {
    await page.goto(admin('/crm?tab=consent'));
    await expect(page.getByTestId('crm-consent-panel')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText('Current Record')).toBeVisible();

    // Verify current record
    await expect(page.getByText('Consented').first()).toBeVisible();

    // Suppress contact with reason
    await page.getByRole('switch', { name: 'Suppress contact' }).click();
    await page.getByLabel('Suppression Reason *').fill('Direct opt-out requested via phone call');
    await page.getByTestId('save-consent-button').click();

    await expect(page.getByText('Suppressed (Blocked)')).toBeVisible();
  });
});
