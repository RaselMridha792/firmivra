import { expect, test, type Locator, type Page } from '@playwright/test';

// R3-R12, in mock mode at phone width (375 px): every Help icon across the Templates areas has a
// spoken name and description, opens on a tap and on keyboard focus, stays inside the screen, and
// closes with Escape without closing the dialog it is in; the page does not scroll sideways and
// its main actions stay reachable.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/templates`;
test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

const helps = (scope: Page | Locator) => scope.getByRole('button', { name: /^About / });

async function noSideScroll(page: Page) {
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wide).toBeLessThanOrEqual(1);
}

/** Each Help icon in `scope`: named, described, opens on a tap inside the screen, Escape closes. */
async function checkHelps(page: Page, scope: Page | Locator, least: number) {
  const icons = helps(scope);
  await expect(icons.first()).toBeVisible({ timeout: 60_000 });
  const count = await icons.count();
  expect(count).toBeGreaterThanOrEqual(least);
  for (let i = 0; i < count; i += 1) {
    const icon = icons.nth(i);
    await icon.scrollIntoViewIfNeeded();
    const box = await icon.boundingBox();
    // A target of at least 24 by 24 px (WCAG 2.2 target size, minimum).
    expect(box!.width).toBeGreaterThanOrEqual(24);
    expect(box!.height).toBeGreaterThanOrEqual(24);
    await expect(icon).toHaveAccessibleDescription(/\S{3,}/);
    await icon.tap();
    await expect(icon).toHaveAttribute('aria-expanded', 'true');
    const tip = page.getByTestId('help-tip');
    await expect(tip).toBeVisible();
    const t = await tip.boundingBox();
    expect(t!.x).toBeGreaterThanOrEqual(0);
    expect(t!.x + t!.width).toBeLessThanOrEqual(375);
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    await expect(icon).toHaveAttribute('aria-expanded', 'false');
  }
}

test('R3-R12: the overview and a library at phone width', async ({ page }) => {
  await page.goto(base);
  await checkHelps(page, page, 3);
  await noSideScroll(page);
  await expect(page.getByRole('button', { name: /Import Template/ }).first()).toBeVisible();

  await page.goto(`${base}/library/email`);
  await expect(page.getByTestId('library-page')).toBeVisible({ timeout: 60_000 });
  await checkHelps(page, page, 2);
  await noSideScroll(page);
});

test('R3-R12: the editor, by keyboard as well as by tap', async ({ page }) => {
  await page.goto(`${base}/new?kind=EMAIL`);
  await checkHelps(page, page, 3);
  await noSideScroll(page);
  // Keyboard: focus shows the bubble, Escape closes it, focus stays on the icon.
  const icon = helps(page).first();
  await icon.focus();
  await expect(page.getByTestId('help-tip')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('help-tip')).toBeHidden();
  await expect(icon).toBeFocused();
  // The main action stays reachable.
  await expect(page.getByRole('button', { name: 'Save as Draft' }).first()).toBeVisible();
});

test('R3-R12: Help inside a dialog closes without closing the dialog', async ({ page }) => {
  await page.goto(base);
  await page
    .getByRole('button', { name: /Import Template/ })
    .first()
    .click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog');
  await checkHelps(page, dialog, 1);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toBeVisible();
  await noSideScroll(page);
});

test('R3-R12: Preview shows the footer of a template that is emailed from an invoice, and none where its email has none', async ({
  page,
}) => {
  const body = page
    .getByTestId('preview-dialog')
    .locator('iframe[data-testid="preview-body"]')
    .contentFrame();
  const open = async (slug: string) => {
    await page.goto(`${base}/library/${slug}`);
    await page
      .getByRole('button', { name: /^Preview / })
      .first()
      .click({ timeout: 60_000 });
    await expect(body.locator('body')).toContainText(/\S/);
  };
  await open('invoice-payment');
  await expect(body.locator('[data-part="footer"]')).toContainText('100 Main Street');
  await expect(page.getByTestId('footer-email-only')).toContainText('only when it is emailed');
  await open('appointment');
  await expect(body.locator('[data-part="footer"]')).toHaveCount(0);
  await expect(page.getByTestId('footer-email-only')).toHaveCount(0);
});
