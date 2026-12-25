// Intake guide B: the Business Development form. Mock mode. Synthetic data only.
import { expect, test } from '@playwright/test';
import { fillRest, startForm } from './arfan-intake-helpers';

test.describe.configure({ timeout: 240_000 });

test('BD-01.1: every screen opens with its own step label, never "Almost Done!"', async ({
  page,
}) => {
  await startForm(page, 'business-development');
  const line = page.getByTestId('step-line');
  const body = page.locator('body');
  await expect(line).toHaveText('Step 1 of 4: Your Information & Services');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Intake Form');
  await expect(body).not.toContainText(/almost done/i);
  await page.screenshot({ path: 'test-results/bd-011-1440.png' });
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(line).toBeVisible();
  await page.screenshot({ path: 'test-results/bd-011-390.png' });
  await page.setViewportSize({ width: 1440, height: 1000 });

  for (const [n, label] of [
    [2, 'Business Details'],
    [3, 'Additional Information'],
    [4, 'Review & Submit'],
  ] as const) {
    await fillRest(page);
    await page.getByTestId('intake-next').click();
    await expect(line).toHaveText(`Step ${String(n)} of 4: ${label}`, { timeout: 30_000 });
    await expect(body).not.toContainText(/almost done/i);
  }
});
