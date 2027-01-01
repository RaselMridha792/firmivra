import { expect, type Page } from '@playwright/test';

/** The page at both widths, for the pull request; never wider than the screen. */
export async function shoot(page: Page, name: string) {
  for (const [width, height, label] of [
    [1440, 1000, 'desktop'],
    [390, 844, '390'],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `e2e/screenshots/${name}-${label}.png` });
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}
