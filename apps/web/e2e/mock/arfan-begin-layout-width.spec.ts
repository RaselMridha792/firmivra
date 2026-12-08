// Begin Online at a wide screen: the form lines up with the site header and footer, so the title
// line and the stepper never reach past the logo or the Schedule button. Mock mode.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const origin = `http://portal.localhost:${port}`;

/** The left and right edges of the element the selector finds, in CSS pixels. */
const edges = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const box = document.querySelector(sel)!.getBoundingClientRect();
    return [Math.round(box.left), Math.round(box.right)];
  }, selector);

for (const path of ['/lvp/begin', '/lvp/begin/annual-tax', '/lvp/begin/payroll']) {
  test(`${path} is as wide as the header and footer`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1580, height: 940 });
    await page.goto(`${origin}${path}`);
    await expect(page.locator('footer')).toBeVisible({ timeout: 60_000 });
    const header = await edges(page, 'header > div');
    const footer = await edges(page, 'footer > div');
    expect(footer).toEqual(header);
    if (path !== '/lvp/begin') {
      const form = await edges(page, '[data-testid="intake-page"] > div');
      expect(form).toEqual(header);
    }
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(wide).toBe(false);
  });
}
