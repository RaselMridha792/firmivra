import { expect, type Page, test } from '@playwright/test';

// Settings, the open rows of Review One (mock mode, as the Owner): OV-7 (the header search opens an
// office), OV-12 (Change Manager, View History), OV-17 (who made a change), CC-1 (links, connected
// apps) and LOC-Edit-03 with CC-8 (every way out of a changed form asks). Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
test.describe.configure({ timeout: 180_000 });

const shoot = async (page: Page, name: string) => {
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
};

test('OV-7: an office found in the header search opens its profile', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/overview'));
  const search = page.getByRole('searchbox', { name: /Search clients, locations/ });
  await search.fill('Lawrenceville');
  const offices = page.getByRole('region', { name: 'Search results' }).getByRole('region', {
    name: 'Locations',
  });
  await offices.getByRole('link', { name: /Lawrenceville Office/ }).click({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/settings\/locations\?location=/, { timeout: 60_000 });
  await expect(page.getByTestId('location-profile')).toContainText('Lawrenceville Office', {
    timeout: 60_000,
  });
});

test('OV-12: Change Manager and View History from the row menu', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/overview'));
  const more = page.getByRole('button', { name: 'More actions for Lawrenceville Office' });
  await more.click({ timeout: 60_000 });
  await page.getByRole('menuitem', { name: 'Change Manager' }).click();
  const change = page.getByTestId('reassign-manager-dialog');
  await change.getByLabel('New manager').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Reassign Now' }).click();
  await expect(page.getByText(/now manages Lawrenceville Office\./)).toBeVisible();

  await more.click();
  await page.getByRole('menuitem', { name: 'View History' }).click();
  const history = page.getByTestId('location-history');
  await expect(history.getByRole('listitem').first()).toContainText('by Mock User');
  await shoot(page, 'settings-location-history');
});

test('OV-17, CC-1: activity says who and opens its page; connected apps', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/overview'));
  const activity = page.getByTestId('recent-admin-activity');
  await expect(activity.getByText('by Mock User').first()).toBeVisible({ timeout: 60_000 });
  await expect(activity.getByRole('link', { name: 'Branding settings updated' })).toHaveAttribute(
    'href',
    '/settings/branding',
  );
  // The connected apps have no mock, so the card shows a part that did not load: Retry, not zero.
  await expect(
    page.getByTestId('connected-apps').getByRole('button', { name: 'Retry' }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: 'Manage Integrations' })).toHaveAttribute(
    'href',
    '/integrations',
  );
  await activity.scrollIntoViewIfNeeded();
  await shoot(page, 'settings-overview-activity');
});

test('LOC-Edit-03, CC-8: a changed form asks on the side menu too, and Stay keeps it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/locations/new'));
  await page.getByLabel('Location Name *').fill('Fake Norcross Office', { timeout: 60_000 });
  const menu = page.getByRole('navigation', { name: 'Settings' });
  await menu.getByRole('link', { name: 'Branding' }).click();
  await expect(page.getByTestId('leave-guard')).toBeVisible();
  await page.getByRole('button', { name: 'Stay on this page' }).click();
  await expect(page.getByLabel('Location Name *')).toHaveValue('Fake Norcross Office');
  await menu.getByRole('link', { name: 'Branding' }).click();
  await page.getByRole('button', { name: 'Leave without saving' }).click();
  await expect(page).toHaveURL(/\/settings\/branding$/, { timeout: 60_000 });
});

test('LOC-OV-24: Manage Staff opens the directory with that office’s staff', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/overview'));
  const row = page.getByTestId('overview-location-row').filter({ hasText: 'Virtual Office' });
  const count = await row
    .getByRole('button', { name: /staff at Virtual Office/ })
    .innerText({ timeout: 60_000 });
  await page.getByRole('button', { name: 'More actions for Virtual Office' }).click();
  await page.getByRole('menuitem', { name: 'Manage Staff' }).click();
  await page.getByRole('link', { name: /this location.s staff there/ }).click();
  await expect(page).toHaveURL(/\/team\?location=/, { timeout: 60_000 });
  const location = page.getByRole('combobox', { name: 'Location' });
  await expect(location.locator('option:checked')).toHaveText('Virtual Office');
  await expect(page.getByRole('link', { name: /@/ }).or(page.getByText(/@.*\./))).toHaveCount(
    Number(count),
  );
  await shoot(page, 'settings-staff-by-office');
});

/** Create Staff, step 1: the smallest record, saved. */
async function saveNewManager(page: Page) {
  await page.getByLabel('First Name *').fill('Fake', { timeout: 60_000 });
  await page.getByLabel('Last Name *').fill('Manager');
  await page.getByLabel('Work Email *').fill('fake.manager@example.test');
  await page.getByRole('button', { name: /Department\(s\) \*/ }).click();
  await page.getByRole('checkbox', { name: 'Tax' }).check();
  await page.keyboard.press('Escape');
  await page.getByLabel('Job Title *').fill('Office Manager');
  await page.getByLabel('Role *').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Save Staff Record' }).click();
  await expect(page).toHaveURL(/\/team\/[0-9a-f-]{36}\/created$/, { timeout: 30_000 });
}

test('LOC-Edit-06: Create New Manager leads back to the location', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/overview'));
  await page
    .getByRole('button', { name: 'More actions for Lawrenceville Office' })
    .click({ timeout: 60_000 });
  await page.getByRole('menuitem', { name: 'Change Manager' }).click();
  await page.getByRole('link', { name: 'Create New Manager in Staff Management' }).click();
  await saveNewManager(page);
  const back = page.getByTestId('manager-return');
  await expect(back).toContainText('Lawrenceville Office');
  await expect(back).toContainText(
    'Fake Manager can be chosen as manager after accepting the invitation.',
  );
  await shoot(page, 'settings-manager-return');
  await back.getByRole('link', { name: 'Return to Lawrenceville Office' }).click();
  // They have not accepted the invitation: the dialog says so, and nobody else is chosen for them.
  await expect(page.getByTestId('manager-not-joined')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel('New manager')).toHaveValue('');
});

test('LOC-Edit-06: the way back is kept also when the edit form had unsaved changes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/locations'));
  await page
    .getByRole('row', { name: /Lawrenceville Office/ })
    .getByRole('link', { name: 'Edit' })
    .click({ timeout: 60_000 });
  await page.getByLabel('Alternate Phone').fill('(555) 010-0199', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Reassign Manager' }).click();
  await page.getByRole('link', { name: 'Create New Manager in Staff Management' }).click();
  await page.getByRole('button', { name: 'Leave without saving' }).click();
  await expect(page).toHaveURL(/\/team\/new\?managerFor=/, { timeout: 60_000 });
  await saveNewManager(page);
  await expect(
    page
      .getByTestId('manager-return')
      .getByRole('link', { name: 'Return to Lawrenceville Office' }),
  ).toBeVisible();
});

test('PRF-B5 to B9: Company Profile shows links and the branding, changed on Branding', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/profile'));
  const links = page.getByTestId('company-links');
  await links
    .getByRole('button', { name: 'Copy the Client portal link' })
    .click({ timeout: 60_000 });
  await expect(links.getByText('Copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/lvp\/sign-in$/);
  await expect(links.getByRole('link', { name: /\/lvp\/book\// }).first()).toBeVisible();
  await expect(links.getByRole('link', { name: /\/lvp\/sign-up$/ })).toBeVisible();
  // Open to clients, but its service is not active: nobody can book it, so its link is not here.
  await expect(links).toContainText('Tax consultation');
  await expect(links).not.toContainText('Payroll setup call');

  // Shown here, never edited here.
  await expect(page.getByTestId('logo-status')).toContainText('Favicon');
  await expect(page.getByTestId('brand-color-status')).toContainText('Primary');
  for (const gone of ['theme-colors', 'theme-options', 'brand-colors', 'login-page'])
    await expect(page.getByTestId(gone)).toHaveCount(0);
  for (const [name, href] of [
    ['Customize Theme', '/settings/branding#theme'],
    ['Customize Login Page', '/settings/branding#login'],
  ] as const)
    await expect(page.getByRole('link', { name }).first()).toHaveAttribute('href', href);

  const quick = page.getByTestId('quick-actions');
  await quick.getByRole('button', { name: 'Preview Login Page' }).click();
  await expect(page.getByRole('dialog').getByTestId('preview-login')).toBeVisible();
  await page.keyboard.press('Escape');
  await quick.getByRole('button', { name: 'Edit Contact Information' }).click();
  await expect(page.getByLabel('Address', { exact: true })).toBeFocused();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shoot(page, 'settings-company-profile');

  await quick.getByRole('link', { name: 'Customize Theme' }).click();
  await expect(page).toHaveURL(/\/settings\/branding#theme$/, { timeout: 60_000 });
  await expect(page.getByTestId('theme-colors')).toBeVisible({ timeout: 60_000 });
  await shoot(page, 'settings-branding');
});

test('PRF-B5: no sign-up link until the Terms and Privacy are published', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('fv-mock-empty', 'legal'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app('/settings/profile'));
  const links = page.getByTestId('company-links');
  await expect(
    links.getByRole('link', { name: 'Publish your Terms and Privacy first' }),
  ).toHaveAttribute('href', '/settings/legal', { timeout: 60_000 });
  await expect(links.getByRole('link', { name: /\/sign-up$/ })).toHaveCount(0);
});

test('CC-8: a change put back is no change: nothing to save and nothing to ask', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/branding'));
  const logoText = page.getByLabel('Show Logo Text in Sidebar');
  await logoText.click({ timeout: 60_000 });
  await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
  await logoText.click();
  await expect(page.getByText('Unsaved changes', { exact: true })).toHaveCount(0);
  await page
    .getByRole('navigation', { name: 'Settings' })
    .getByRole('link', { name: 'Locations' })
    .click();
  await expect(page).toHaveURL(/\/settings\/locations$/, { timeout: 60_000 });
  await expect(page.getByTestId('leave-guard')).toHaveCount(0);
});

test('CC-8: an unsaved colour asks before the page is left', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/branding'));
  await page.getByLabel('Sidebar Color', { exact: true }).fill('#123456', { timeout: 60_000 });
  await page
    .getByRole('navigation', { name: 'Settings' })
    .getByRole('link', { name: 'Locations' })
    .click();
  await expect(page.getByTestId('leave-guard')).toBeVisible();
});

test('G-WF-3: Custom Workflows lists the firm’s automations with their steps in order', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/workflow'));
  const card = page.getByTestId('custom-workflows');
  await expect(card.getByText(/^Steps, in order: /).first()).toBeVisible({ timeout: 60_000 });
  await expect(card).toContainText("Your firm's automations. The steps of each run in the order");
  await expect(card).not.toContainText(/stage/i);
  await expect(card.getByRole('link', { name: 'Create Workflow' })).toHaveAttribute(
    'href',
    '/automations/new?from=workflow',
  );
  await card
    .getByRole('button', { name: /^Actions for / })
    .first()
    .click();
  for (const name of ['View / Edit', 'Duplicate'])
    await expect(page.getByRole('menuitem', { name })).toBeVisible();
  await page.keyboard.press('Escape');
  await shoot(page, 'settings-custom-workflows');
});

test('CC-4: the firm’s own message, background and browser icon on its sign-in page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`http://portal.localhost:${port}/lvp/sign-in`);
  await expect(
    page.getByText('Welcome back. Your tax documents are ready when you are.'),
  ).toBeVisible({
    timeout: 60_000,
  });
  const background = page.getByTestId('login-background');
  await expect(background).toBeVisible();
  // The picture itself arrived, not only its place.
  await expect
    .poll(() => background.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), {
      timeout: 30_000,
    })
    .toBeGreaterThan(0);
  await expect(page.locator('link[data-firm="favicon"]')).toHaveAttribute('href', /lvp-logo/);
  await shoot(page, 'settings-portal-sign-in');
});
