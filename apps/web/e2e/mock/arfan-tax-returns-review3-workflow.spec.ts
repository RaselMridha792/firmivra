import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const portal = (path: string) => `http://portal.localhost:${port}/lvp${path}`;

test.describe('Tax Returns Review 3 Follow-up: Workflow Queues, Compound Status, and Submit Clarity', () => {
  test('Tax Returns overview renders workflow queue pills and compound status badges', async ({
    page,
  }) => {
    await page.goto(app('/tax-returns'));
    const queues = page.getByTestId('workflow-queues');
    await expect(queues).toBeVisible({ timeout: 45_000 });

    // Verify all queue pills exist
    await expect(queues.getByTestId('queue-pill-all')).toBeVisible();
    await expect(queues.getByTestId('queue-pill-review')).toBeVisible();
    await expect(queues.getByTestId('queue-pill-ready_to_file')).toBeVisible();
    await expect(queues.getByTestId('queue-pill-due_soon')).toBeVisible();
    await expect(queues.getByTestId('queue-pill-overdue')).toBeVisible();
    await expect(queues.getByTestId('queue-pill-unassigned')).toBeVisible();

    // Verify compound status badge is rendered in the table
    const firstCompound = page.locator('[data-testid^="compound-status-"]').first();
    await expect(firstCompound).toBeVisible();

    // Verify it contains a status badge and next-action / owner text
    const spanCount = await firstCompound.locator('span').count();
    expect(spanCount).toBeGreaterThan(1);

    // Test clicking a queue pill (e.g. Ready for Review)
    await queues.getByTestId('queue-pill-review').click();
    await expect(queues.getByTestId('queue-pill-review')).toHaveAttribute('aria-pressed', 'true');

    // Switch back to All
    await queues.getByTestId('queue-pill-all').click();
    await expect(queues.getByTestId('queue-pill-all')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Public intake form displays clear start form and submit elements', async ({ page }) => {
    // Navigate to public intake start page for annual tax
    await page.goto(portal('/begin/annual-tax'));
    await expect(page.getByLabel('First Name *')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('button', { name: 'Start My Form' })).toBeVisible();

    await page.getByLabel('First Name *').fill('Avery');
    await page.getByLabel('Last Name *').fill('Example');
    await page.getByLabel('Email Address *').fill('avery@example.test');
    await page.getByRole('button', { name: 'Start My Form' }).click();

    // Verify stepper starts and intake form loads
    await expect(page.getByTestId('intake-next')).toBeVisible({ timeout: 15_000 });
  });
});
