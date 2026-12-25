// Intake Forms Review 3 SH-03: every Begin Online form uses the Payroll header: the service as a
// spaced eyebrow over "Intake Form", "Step X of Y: {step}" under it, the stepper with each step's
// description as a tip on its title, and the step's navy banner. Mock mode. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const origin = `http://portal.localhost:${port}`;

const FORMS = [
  'annual-tax',
  'quarterly-tax',
  'bookkeeping',
  'payroll',
  'tax-planning',
  'business-development',
] as const;

async function start(page: Page, path: string) {
  await page.goto(`${origin}/lvp/begin/${path}`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();
  await expect(page.locator('[aria-current="step"]')).toContainText(/./, { timeout: 60_000 });
}

/** Each step's number sits in a circle, not an oval. */
async function expectCircles(page: Page) {
  const sizes = await page
    .getByRole('list', { name: 'Intake progress' })
    .locator('li > button')
    .evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { width: r.width, height: r.height };
      }),
    );
  expect(sizes.length).toBeGreaterThan(0);
  for (const { width, height } of sizes) expect(Math.abs(width - height)).toBeLessThanOrEqual(1);
}

for (const path of FORMS) {
  test(`${path}: the Payroll header on its first step`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await start(page, path);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Intake Form');
    const line = page.getByTestId('step-line');
    await expect(line).toHaveText(/^Step 1 of \d: .+/);
    const total = Number((await line.textContent())!.match(/of (\d)/)![1]);
    expect(total).toBeGreaterThanOrEqual(3);
    await expectCircles(page);
    await page.screenshot({ path: `test-results/review3-header-${path}.png`, fullPage: false });
  });
}

test('a step description shows as a tip on its title, not under it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await start(page, 'annual-tax');
  await expect(page.getByTestId('step-line')).toBeVisible();
  // The first step whose description is set (a hidden tip is still in the page).
  const step = page
    .getByRole('list', { name: 'Intake progress' })
    .locator('li:has([role="tooltip"])')
    .first();
  const tip = step.getByRole('tooltip');
  await expect(tip).toBeHidden();
  const title = step.getByTestId('step-title');
  await title.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(/\w/);
  // The number is set larger than the title under it.
  const size = (el: Element) => parseFloat(getComputedStyle(el).fontSize);
  const numberSize = await step.getByRole('button', { name: /^Go to / }).evaluate(size);
  expect(numberSize).toBeGreaterThan(await title.evaluate(size));
  await page.screenshot({ path: 'test-results/review3-header-step-tip.png' });
  await page.mouse.move(0, 0);
  await expect(tip).toBeHidden();
});

test('only a step that can be opened looks clickable', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await start(page, 'annual-tax');
  const bar = page.getByRole('list', { name: 'Intake progress' });
  // The current step opens on a click on its title: a pointer, and the title lights on hover.
  const current = bar.locator('li[aria-current="step"]').getByTestId('step-title');
  await expect(current).toHaveCSS('cursor', 'pointer');
  const colour = await current.evaluate((el) => getComputedStyle(el).color);
  await current.hover();
  await expect(current).not.toHaveCSS('color', colour);
  // A step not reached yet can't be opened: no pointer, and its title keeps its colour.
  const later = bar.locator('li').last().getByTestId('step-title');
  await expect(later).toHaveCSS('cursor', 'default');
  const laterColour = await later.evaluate((el) => getComputedStyle(el).color);
  await later.hover();
  await expect(later).toHaveCSS('color', laterColour);
});

test('the header has no sideways scroll at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page, 'annual-tax');
  await expect(page.getByTestId('step-line')).toBeVisible();
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});

test('a form the firm sent has the same header in the portal', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/intake`);
  const row = page
    .getByTestId('sent-intakes')
    .getByRole('listitem')
    .filter({ hasText: 'Not Started' })
    .first();
  // Client Portal Review 3 (on main since Dec 15): a form not started opens with Start.
  await row.getByRole('link', { name: /^Start: / }).click();
  const form = page.getByTestId('assigned-intake');
  await expect(form.getByRole('heading', { level: 1 })).toContainText('Intake Form', {
    timeout: 60_000,
  });
  await expect(form.getByTestId('step-line')).toHaveText(/^Step 1 of \d: .+/);
  await expectCircles(page);
  await page.screenshot({ path: 'test-results/review3-header-portal.png' });
});
