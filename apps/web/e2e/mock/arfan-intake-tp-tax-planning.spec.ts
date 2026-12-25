// Intake guide B: the Tax Planning form. Mock mode. Synthetic data only.
import { expect, test } from '@playwright/test';
import { fillRest, startForm } from './arfan-intake-helpers';

test.describe.configure({ timeout: 240_000 });

test('TP-01.1: "Review. Sign. Submit." is on the last screen, not the first', async ({ page }) => {
  await startForm(page, 'tax-planning');
  const line = page.getByTestId('step-line');
  const words = page.getByText('Review. Sign. Submit.').filter({ visible: true });
  await expect(line).toHaveText('Step 1 of 4: Client, Business & Tax Profile');
  await expect(words).toHaveCount(0);
  await page.screenshot({ path: 'test-results/tp-011-first-1440.png' });

  for (const n of [2, 3, 4]) {
    await fillRest(page);
    await page.getByTestId('intake-next').click();
    await expect(line).toHaveText(new RegExp(`^Step ${String(n)} of 4`), { timeout: 30_000 });
    await expect(words).toHaveCount(n === 4 ? 1 : 0);
  }
  await expect(line).toHaveText('Step 4 of 4: Review & Submit');
  await page.screenshot({ path: 'test-results/tp-011-last-1440.png' });
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(words).toBeVisible();
  await words.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/tp-011-last-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});
