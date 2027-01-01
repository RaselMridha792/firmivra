// Intake guide A (AT-02.3, AT-03.3, AT-03.5, AT-05.4, AT-06.4): a submitted Annual Tax form shows
// the preparer the answers to check, by dependent, with a way to the Notes tab. Mock mode, as an
// Owner. Synthetic data only.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const form = (n: number, tab = '') =>
  `http://app.localhost:${port}/intake-forms/0199c0d0-0a00-7000-8000-${String(n).padStart(12, '0')}${tab}`;

test('the Overview lists the flagged answers of a submitted form', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(form(3));
  const card = page.getByTestId('card-flags');
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card.getByRole('heading', { name: 'Review These Answers' })).toBeVisible();
  await expect(card).toContainText('Dependent 1');
  await expect(card).toContainText('how many months did this dependent live with you?');
  await expect(card).toContainText('Could anyone else claim this person');
  await expect(card).toContainText('Not sure');
  await card.getByRole('link', { name: 'Add a preparer note on the Notes tab' }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await page.screenshot({ path: 'test-results/guide-a-flags.png' });
});

test('a form only sent has no flag card', async ({ page }) => {
  await page.goto(form(4));
  await expect(page.getByTestId('card-ready')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('card-flags')).toHaveCount(0);
});

test('390 px: the flag card does not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(form(3));
  await expect(page.getByTestId('card-flags')).toBeVisible({ timeout: 60_000 });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});
