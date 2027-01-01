import { expect, test } from '@playwright/test';

// Business Advisory Review 3 BA-07 (Acceptance review), in mock mode: the PDF step of the client
// workflow. Staff download a version from Version History, and the client downloads the plan
// version they read from the portal (mocks/business-advisory.ts, mocks/my-advisory.ts). The
// whole workflow, invitation to closeout, runs against the API in
// apps/api/test/e2e/advisory-workflow.e2e.test.ts.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('BA-07: Version History downloads a version as the PDF the client gets', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/business-advisory/plans'));
  const list = page.getByTestId('ba-plans');
  const growth = list.getByRole('row').filter({ hasText: 'Business Growth Plan' }).first();
  await growth.getByRole('button', { name: 'v1' }).click({ timeout: 60_000 });
  const versions = page.getByTestId('plan-versions');
  const download = page.waitForEvent('download');
  await versions.getByRole('button', { name: 'Download Version 1 as a PDF' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^\d{4}-business-growth-plan-v1\.pdf$/);
  await expect(versions.getByRole('alert')).toHaveCount(0);
});

test('BA-07: the client downloads the plan version they read as a PDF', async ({ page }) => {
  await page.goto(portal('/lvp/services/advisory'));
  await page
    .getByTestId('advisory-plan-row')
    .filter({ hasText: '2026 Growth Plan (sample)' })
    .getByRole('link')
    .click({ timeout: 60_000 });
  await expect(page.getByTestId('page-title')).toHaveText('2026 Growth Plan (sample)', {
    timeout: 60_000,
  });
  const download = page.waitForEvent('download');
  await page
    .getByRole('button', { name: '2026 Growth Plan (sample), version 2, as a PDF' })
    .click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('2026-growth-plan-sample-v2.pdf');
});
