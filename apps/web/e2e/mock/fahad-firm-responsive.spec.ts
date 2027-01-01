import { expect, test } from '@playwright/test';
import { clientFixtures } from '../../src/mocks/clients';

test.beforeEach(async ({ page }) => {
  // Invoice draft actions read clients; that module has no API mock implementation.
  await page.route('**/api/v1/business/clients/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1);
    route.fulfill({
      json: clientFixtures().find((client) => client.id === id) ?? clientFixtures()[0],
    });
  });
});

const port = Number(process.env['WEB_PORT'] ?? '3000') + 1;
for (const width of [320, 375, 768, 820, 1024, 1440]) {
  for (const route of [
    'leads',
    'calendar',
    'invoices',
    'workspaces',
    'team',
    'audit-log',
    'settings/profile',
  ]) {
    test(`${route} has no horizontal scrolling at ${width}px`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(`http://app.localhost:${port}/${route}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      if (route === 'leads') {
        await expect(page.getByPlaceholder(/Search leads/)).toBeVisible();
      }
      if (route === 'invoices' || route === 'workspaces') {
        const id = route === 'invoices' ? 'invoices' : 'workspace';
        await expect(page.getByTestId(`${id}-${width < 1280 ? 'cards' : 'table'}`)).toBeVisible();
      }
      if (route === 'audit-log') {
        await expect(
          width < 1280
            ? page.getByTestId('audit-mobile-cards')
            : page.getByRole('table', { name: 'Audit log' }),
        ).toBeVisible();
      }
      if (route === 'calendar') {
        await expect(page.locator('[role="group"][aria-label^="Week of"]').first()).toBeVisible();
      }
      if (route === 'settings/profile') {
        await expect(page.getByText('Company Information').first()).toBeVisible();
      }
      await page.evaluate(() => document.fonts.ready);
      // Tab strips, calendar grids and wide tables scroll sideways on purpose; the page itself
      // must never scroll, and every visible select must stay inside the viewport.
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      const text = await page.locator('main').innerText();
      expect(text).not.toMatch(/coming soon|not built|lorem ipsum|placeholder/i);
      for (const select of await page.locator('select').all()) {
        if (!(await select.isVisible())) continue;
        const box = await select.boundingBox();
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      }
      await page.screenshot({
        path: info.outputPath(`${route.replace('/', '-')}-${width}.png`),
        fullPage: true,
      });
    });
  }
}
