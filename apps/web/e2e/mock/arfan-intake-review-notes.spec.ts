// Intake guide A, the lead's Dec 17 review notes on #1927 and #1919 (#74): the stepper's tips are
// reached by keyboard and by a tap, close on Esc and can be moused onto; a firm's own form with
// many steps gets a compact stepper, so at 1165 px the Help rail never covers Continue; the
// Local payments pair each quarter's amount and date. Mock mode. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const origin = `http://portal.localhost:${port}`;

/** Begin Online's Annual Tax form, on its first step. */
async function startAnnual(page: Page) {
  await page.goto(`${origin}/lvp/begin/annual-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();
  await expect(page.locator('[aria-current="step"]')).toContainText(/./, { timeout: 60_000 });
}

/** The portal's Quarterly Tax form the firm sent, opened from Intake Forms. */
async function openSentQuarterly(page: Page, manySteps: boolean) {
  await page.goto(`${origin}/lvp/intake`);
  if (manySteps) {
    // A firm's own form from the builder: one step per section (the mock's switch).
    await page.evaluate(() =>
      sessionStorage.setItem('firmivra-mock:builder-steps', 'QUARTERLY_TAX'),
    );
    await page.reload();
  }
  await page.getByRole('link', { name: 'Start: Quarterly Tax Intake Form' }).click();
  await expect(page.getByTestId('step-line')).toHaveText(/^Step 1 of \d+: /, { timeout: 60_000 });
}

test('a step not reached yet: its tip opens by keyboard and by a tap, and Esc closes it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await startAnnual(page);
  const bar = page.getByRole('list', { name: 'Intake progress' });
  const later = bar.locator('li:has([role="tooltip"]):not([aria-current])').last();
  const tip = later.getByRole('tooltip');
  const number = later.getByRole('button', { name: /^Go to / });
  // Not openable, but still in the tab order, so its tip can be read.
  await expect(number).toHaveAttribute('aria-disabled', 'true');
  await number.focus();
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  // A tap on its title (touch has no hover) opens the tip; it doesn't open the step.
  const where = await page.getByTestId('step-line').textContent();
  await page.mouse.move(0, 0);
  await later.getByTestId('step-title').click();
  await expect(tip).toBeVisible();
  await expect(page.getByTestId('step-line')).toHaveText(where!);
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
});

test('the mouse can move from a step title onto its tip', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await startAnnual(page);
  const step = page
    .getByRole('list', { name: 'Intake progress' })
    .locator('li:has([role="tooltip"])')
    .first();
  const tip = step.getByRole('tooltip');
  await step.getByTestId('step-title').hover();
  await expect(tip).toBeVisible();
  const box = (await tip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 6, { steps: 5 });
  await expect(tip).toBeVisible();
});

test('1165 px: a form with many steps has a compact stepper and Continue takes a click', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1165, height: 900 });
  await openSentQuarterly(page, true);
  const bar = page.getByRole('list', { name: 'Intake progress' });
  expect(await bar.locator('li').count()).toBeGreaterThan(6);
  // Numbers only: the current step's title shows, another's is in its tip.
  await expect(bar.locator('li[aria-current="step"]').getByTestId('step-title')).toBeVisible();
  const other = bar.locator('li').nth(4);
  // Kept for screen readers only.
  await expect(other.getByTestId('step-title')).toHaveClass(/\bsr-only\b/);
  await other.getByRole('button', { name: /^Go to / }).hover();
  await expect(other.getByRole('tooltip')).toBeVisible();
  await expect(other.getByRole('tooltip')).toContainText(/\w/);
  // The bar is no wider than the form, so the Help rail is beside it, not over it.
  const rail = (await page
    .getByRole('complementary', { name: 'Help and shortcuts' })
    .boundingBox())!;
  const barBox = (await bar.boundingBox())!;
  expect(barBox.x + barBox.width).toBeLessThanOrEqual(rail.x);
  const next = page.getByRole('button', { name: /^Continue/ });
  await next.scrollIntoViewIfNeeded();
  const box = (await next.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(rail.x);
  const hit = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x!, y!)?.closest('button')?.textContent ?? '',
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  expect(hit).toMatch(/^Continue/);
  await page.screenshot({ path: 'test-results/intake-review-notes-1165.png' });
});

test('1165 px: the built-in form keeps its full stepper with titles', async ({ page }) => {
  await page.setViewportSize({ width: 1165, height: 900 });
  await openSentQuarterly(page, false);
  const bar = page.getByRole('list', { name: 'Intake progress' });
  await expect(bar.getByTestId('step-title')).toHaveCount(await bar.locator('li').count());
  for (const title of await bar.getByTestId('step-title').all()) await expect(title).toBeVisible();
});
