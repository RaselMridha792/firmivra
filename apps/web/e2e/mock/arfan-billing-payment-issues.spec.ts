import { expect, test } from '@playwright/test';

// SA-BIL-A2: Super Admin Billing Payment Issues, Retry Engine & Disputes
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const admin = (path: string) => `http://admin.localhost:${port}${path}`;

test.describe('Super Admin Billing: Payment Issues & Action Endpoints (SA-BIL-A2)', () => {
  test('navigates to Payment Issues tab and displays KPI summary and issues table', async ({
    page,
  }) => {
    await page.goto(admin('/billing'));

    // Verify Payment Issues tab exists in BillingTabs
    const tabLink = page.getByRole('link', { name: 'Payment Issues' });
    await expect(tabLink).toBeVisible({ timeout: 45_000 });
    await tabLink.click();

    await expect(page).toHaveURL(admin('/billing/payment-issues'));
    await expect(page.getByTestId('page-title')).toHaveText('Payment Issues & Disputes');

    // Verify KPI summary cards
    await expect(page.getByTestId('kpi-total-issues')).toBeVisible();
    await expect(page.getByTestId('kpi-overdue-invoices')).toBeVisible();
    await expect(page.getByTestId('kpi-failed-retries')).toBeVisible();
    await expect(page.getByTestId('kpi-active-disputes')).toBeVisible();

    // Verify table renders issues
    const table = page.getByTestId('payment-issues-table');
    await expect(table).toBeVisible();
    await expect(table).toContainText('Failed Retry');
    await expect(table).toContainText('Dispute');
  });

  test('filters payment issues by kind (Overdue, Failed Retries, Disputes)', async ({ page }) => {
    await page.goto(admin('/billing/payment-issues'));
    const table = page.getByTestId('payment-issues-table');
    await expect(table).toBeVisible({ timeout: 45_000 });

    // Filter to Failed Retries only
    await page.getByRole('button', { name: /Failed Retries/i }).click();
    await expect(table).toContainText('Failed Retry');
    await expect(table).not.toContainText('Dispute');

    // Filter to Disputes only
    await page.getByRole('button', { name: /Disputes/i }).click();
    await expect(table).toContainText('Dispute');
    await expect(table).not.toContainText('Failed Retry');

    // Switch back to All Issues
    await page.getByRole('button', { name: /All Issues/i }).click();
    await expect(table).toContainText('Failed Retry');
    await expect(table).toContainText('Dispute');
  });

  test('offers no payment retry or failure email', async ({ page }) => {
    await page.goto(admin('/billing/payment-issues'));
    const table = page.getByTestId('payment-issues-table');
    await expect(table).toBeVisible({ timeout: 45_000 });

    await page.getByRole('button', { name: /Failed Retries/i }).click();
    await expect(table).toContainText('Failed Retry');
    await expect(table.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
    await table.getByRole('button', { name: 'More Actions' }).first().click();
    await expect(page.getByRole('menuitem', { name: 'View Retry History' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /Retry Payment/ })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: /Failure Email/ })).toHaveCount(0);
  });

  test('opens retry history modal showing all payment attempts', async ({ page }) => {
    await page.goto(admin('/billing/payment-issues'));
    const table = page.getByTestId('payment-issues-table');
    await expect(table).toBeVisible({ timeout: 45_000 });

    // Open more actions menu for first row
    await table.getByRole('button', { name: 'More Actions' }).first().click();
    await page.getByRole('menuitem', { name: 'View Retry History' }).click();

    // Verify modal is open
    const modal = page.getByRole('dialog', { name: /Payment Attempts & Retries/i });
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('table')).toBeVisible();
    await expect(modal).toContainText('Attempt 1 of 4');

    // Close modal
    await modal.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(modal).not.toBeVisible();
  });

  test('suspends firm account with required audit reason modal', async ({ page }) => {
    await page.goto(admin('/billing/payment-issues'));
    const table = page.getByTestId('payment-issues-table');
    await expect(table).toBeVisible({ timeout: 45_000 });

    // Open action menu
    await table.getByRole('button', { name: 'More Actions' }).first().click();
    await page.getByRole('menuitem', { name: 'Suspend Firm Account' }).click();

    // Verify modal
    const modal = page.getByRole('dialog', { name: /Suspend Firm Account/i });
    await expect(modal).toBeVisible();

    await expect(modal).toContainText('Its subscription and recurring invoices pause until then.');

    // Enter reason and submit
    await modal
      .getByPlaceholder(/Invoices unpaid/i)
      .fill('Non-payment after three reminders; account suspended');
    await modal.getByRole('button', { name: 'Suspend Firm' }).click();

    // Verify success notice
    await expect(page.getByText(/is suspended\. The reason is in the audit log/)).toBeVisible();
  });

  test('closes a firm account with a reason, and says it is final', async ({ page }) => {
    await page.goto(admin('/billing/payment-issues'));
    const table = page.getByTestId('payment-issues-table');
    await expect(table).toBeVisible({ timeout: 45_000 });

    await table.getByRole('button', { name: 'More Actions' }).first().click();
    await page.getByRole('menuitem', { name: 'Close Firm Account' }).click();
    const modal = page.getByRole('dialog', { name: /Close Firm Account/i });
    await expect(modal).toContainText('Closing is final');
    await expect(modal).toContainText('its subscription and recurring invoices end');
    await modal.getByPlaceholder(/Invoices unpaid/i).fill('The firm asked to close its account');
    await modal.getByRole('button', { name: 'Close Firm', exact: true }).click();
    await expect(page.getByText(/is closed\. The reason is in the audit log/)).toBeVisible();
  });

  test('manages dispute: updates notes, attaches evidence, and triggers sync', async ({ page }) => {
    await page.goto(admin('/billing/payment-issues'));
    const table = page.getByTestId('payment-issues-table');
    await expect(table).toBeVisible({ timeout: 45_000 });

    // Filter to disputes
    await page.getByRole('button', { name: /Disputes/i }).click();
    await table.getByRole('button', { name: 'Manage Dispute' }).first().click();

    const modal = page.getByRole('dialog', { name: /Dispute Management/i });
    await expect(modal).toBeVisible();

    // Verify Overview content
    await expect(modal).toContainText('Dispute Reason:');
    await expect(modal).toContainText('Processor Reference:');

    // Switch to Internal Notes tab
    await modal.getByRole('button', { name: 'Internal Notes' }).click();
    const noteArea = modal.locator('textarea#dispute-notes');
    await expect(noteArea).toBeVisible();
    await noteArea.fill('Customer contacted; submitted signed engagement letter.');
    await modal.getByRole('button', { name: 'Save Notes' }).click();
    await expect(page.getByText('Dispute notes updated.')).toBeVisible();

    // Switch to Evidence tab
    await modal.getByRole('button', { name: /Evidence/i }).click();
    await modal.getByLabel('Document Title').fill('Proof_Of_Work.pdf');
    await modal.getByLabel('Document Storage URL').fill('https://files.firmivra.com/proof.pdf');
    await modal.getByRole('button', { name: 'Attach Evidence' }).click();
    await expect(page.getByText('Dispute evidence attached.')).toBeVisible();

    // Trigger Processor Sync
    await modal.getByRole('button', { name: 'Sync Processor' }).click();
    await expect(page.getByText('Dispute synchronized with payment processor.')).toBeVisible();

    // Close modal
    await modal.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(modal).not.toBeVisible();
  });
});
