import { expect, test, type Page } from '@playwright/test';

// Templates Review 3 M18: a service and a package keep the firm's approved intake, agreement and
// workflow templates. Mock mode, as an Owner. Synthetic data only. The mock's store lives for one
// page load.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/services-pricing`;
test.use({ viewport: { width: 1440, height: 1000 } });

const card = (page: Page) => page.getByTestId('service-templates');
const slot = (page: Page, name: string) => card(page).getByRole('region', { name });
async function pick(page: Page, name: string, template: string) {
  await page.locator(`[data-testid="use-template"][data-target="${name}"]`).click();
  await page.getByRole('button', { name: `Use ${template}`, exact: true }).click();
}
/** Opens the first service's or package's own page from its list. */
async function open(page: Page, list: string, href: RegExp) {
  await page.goto(`${base}${list}`);
  const links = page.locator('main a[href]');
  await expect
    .poll(async () => (await hrefs(links)).some((h) => href.test(h)), { timeout: 30_000 })
    .toBe(true);
  const path = (await hrefs(links)).find((h) => href.test(h))!;
  await page.goto(`http://app.localhost:${port}${path.split('?')[0]!.replace(/\/edit$/, '')}`);
  await expect(card(page)).toBeVisible();
}
const hrefs = (links: ReturnType<Page['locator']>) =>
  links.evaluateAll((all) => all.map((a) => a.getAttribute('href') ?? ''));
const ID = '[0-9a-f]{8}-[0-9a-f-]+';
const service = (page: Page) => open(page, '', new RegExp(`^/services-pricing/${ID}(/edit)?`));
const pkg = (page: Page) =>
  open(page, '/packages', new RegExp(`^/services-pricing/packages/${ID}(/edit)?`));

test('M18: a service takes an approved agreement, once, and lets it go', async ({ page }) => {
  await service(page);
  const agreement = slot(page, 'Agreement');
  await expect(agreement).toContainText('No agreement template yet.');
  await pick(page, 'Agreement', 'Sample Engagement Agreement');
  await expect(
    agreement.getByRole('link', { name: 'Sample Engagement Agreement' }),
  ).toHaveAttribute('href', /^\/templates\/[0-9a-f-]+\/edit$/);
  // Only what was chosen changed.
  await expect(slot(page, 'Intake')).toContainText('No intake template yet.');

  await pick(page, 'Agreement', 'Sample Engagement Agreement');
  await expect(card(page).getByRole('alert')).toHaveText('That template is already here.');
  await expect(agreement.getByRole('listitem')).toHaveCount(1);

  await agreement.getByRole('button', { name: 'Remove Sample Engagement Agreement' }).click();
  await expect(agreement).toContainText('No agreement template yet.');
  await expect(card(page).getByRole('alert')).toHaveCount(0);
});

test('M18: a workflow is chosen from workflow and checklist templates only', async ({ page }) => {
  await service(page);
  await page.locator('[data-testid="use-template"][data-target="Workflow"]').click();
  const list = page.getByTestId('template-list');
  await expect(list.getByText('Standard Client Follow-Up Task Checklist')).toBeVisible();
  await expect(list.getByText('Sample Engagement Agreement')).toHaveCount(0);
  await page.getByRole('button', { name: 'Use Standard Client Follow-Up Task Checklist' }).click();
  await expect(slot(page, 'Workflow').getByRole('listitem')).toHaveCount(1);
});

test('M18: a package keeps its own templates', async ({ page }) => {
  await pkg(page);
  await expect(card(page)).toContainText('for this package. Nothing is sent or started by itself.');
  await pick(page, 'Agreement', 'Sample Engagement Agreement');
  await expect(slot(page, 'Agreement').getByRole('listitem')).toHaveCount(1);
  // Its name opens the template itself.
  await slot(page, 'Agreement').getByRole('link', { name: 'Sample Engagement Agreement' }).click();
  await expect(page.getByTestId('template-editor')).toBeVisible({ timeout: 60_000 });
});

test('M18: nothing runs past the screen at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await service(page);
  await pick(page, 'Agreement', 'Sample Engagement Agreement');
  await expect(slot(page, 'Agreement').getByRole('listitem')).toHaveCount(1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
});
