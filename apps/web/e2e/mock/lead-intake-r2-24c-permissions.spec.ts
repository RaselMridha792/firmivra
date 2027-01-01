import { expect, test, type Page } from '@playwright/test';

// Intake Forms Review 3 (R2-24c), in mock mode (playwright.mock.config.ts), as the Owner given
// exactly some Intake Forms capabilities (the mock's fv-mock-grants, as a member's own change in
// Staff Management): each button follows its own permission, as GET /business/dashboard/permissions
// answers and the API checks. Create makes and copies forms, Edit saves and publishes them,
// Delete archives and restores them, Manage changes sharing and the settings. Then the permission
// editor: Manage on Intake Forms changes that one module (View is its one prerequisite) and the
// member keeps their role. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
// The staff mock's sixth member, Hana Kim (Staff: Intake Forms View, Create and Edit).
const HANA = '0199c0a0-0a00-7000-8000-000000000006';

test.describe.configure({ timeout: 180_000 });

/** The tab's member holds exactly these Intake Forms capabilities. */
async function intakeGrants(page: Page, grants: string[]) {
  await page.addInitScript(
    (value) => {
      window.sessionStorage.setItem('fv-mock-grants', value);
    },
    JSON.stringify({ INTAKE_FORMS: grants }),
  );
}

async function openCardMenu(page: Page) {
  const card = page.getByTestId('template-card').first();
  await card.getByRole('button', { name: /^Actions for / }).click();
  return card.getByRole('menu');
}

test('View and Create: create, import and duplicate; no edit, archive, sharing or settings', async ({
  page,
}) => {
  await intakeGrants(page, ['VIEW', 'CREATE']);
  await page.goto(`${app}/intake-forms/templates`);
  await expect(page.getByRole('button', { name: 'Import Template' })).toBeVisible();
  const card = page.getByTestId('template-card').first();
  await expect(card.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  const menu = await openCardMenu(page);
  await expect(menu.getByRole('menuitem', { name: 'Duplicate' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Edit' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Archive' })).toHaveCount(0);
  await menu.getByRole('menuitem', { name: 'Share & Publish' }).click();
  await expect(
    page
      .getByTestId('form-share')
      .getByText('You need Manage permission on Intake Forms to change these.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();

  // Create works without Edit or Manage; the builder then says why it cannot save.
  await page.getByRole('button', { name: 'Create Template', exact: true }).first().click();
  const create = page.getByRole('dialog', { name: 'Create Template' });
  const service = create.getByLabel('Service');
  const first = await service.locator('option').nth(1).getAttribute('value');
  await service.selectOption(first ?? '');
  await create.getByRole('button', { name: 'Create Template', exact: true }).click();
  await expect(page).toHaveURL(/\/intake-forms\/builder\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await expect(page.getByTestId('builder-no-edit')).toHaveText(
    'You need Edit permission on Intake Forms to save or publish this form.',
  );
  await expect(page.getByRole('button', { name: 'Save as Draft' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Publish Form' })).toBeDisabled();

  await page.goto(`${app}/intake-forms/settings`);
  await expect(
    page.getByText('You need Manage permission on Intake Forms to change these settings.').first(),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
});

test('View, Edit and Delete: edit and archive, no create or duplicate', async ({ page }) => {
  await intakeGrants(page, ['VIEW', 'EDIT', 'DELETE']);
  await page.goto(`${app}/intake-forms/templates`);
  const card = page.getByTestId('template-card').first();
  // Edit shows once the member's permissions have arrived; Create never does.
  await expect(card.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create Template', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Import Template' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Duplicate Template' })).toHaveCount(0);
  const menu = await openCardMenu(page);
  await expect(menu.getByRole('menuitem', { name: 'Duplicate' })).toHaveCount(0);
  await menu.getByRole('menuitem', { name: 'Archive' }).click();
  await page
    .getByRole('dialog', { name: 'Archive template?' })
    .getByRole('button', { name: 'Archive Template' })
    .click();
  await expect(page.getByText(/was archived\. Forms already sent with it keep/)).toBeVisible();
});

test('View and Manage: the settings and sharing open; nothing is created or edited', async ({
  page,
}) => {
  await intakeGrants(page, ['VIEW', 'MANAGE']);
  await page.goto(`${app}/intake-forms/settings`);
  await expect(page.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
  await expect(
    page.getByText('You need Manage permission on Intake Forms to change these settings.'),
  ).toHaveCount(0);
  await page.goto(`${app}/intake-forms/templates`);
  const menu = await openCardMenu(page);
  await expect(menu.getByRole('menuitem', { name: 'Share & Publish' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Edit' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Duplicate' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Archive' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create Template', exact: true })).toHaveCount(0);
});

test('the Owner, with every permission, is offered every action', async ({ page }) => {
  await page.goto(`${app}/intake-forms/templates`);
  await expect(
    page.getByRole('button', { name: 'Create Template', exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import Template' })).toBeVisible();
  const menu = await openCardMenu(page);
  for (const item of ['Edit', 'Duplicate', 'Share & Publish', 'Archive']) {
    await expect(menu.getByRole('menuitem', { name: item })).toBeVisible();
  }
  await page.goto(`${app}/intake-forms/settings`);
  await expect(page.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
});

/** Every box of the grid, by its name ("Intake Forms: Manage"), and whether it is ticked. */
async function boxes(page: Page): Promise<Map<string, boolean>> {
  const states = await page
    .getByTestId('effective-permissions')
    .getByRole('checkbox')
    .evaluateAll((all) =>
      all.map((box) => [box.getAttribute('aria-label') ?? '', (box as HTMLInputElement).checked]),
    );
  return new Map(
    states
      .filter(([name]) => !String(name).endsWith(': Full Access'))
      .map(([name, on]) => [String(name), Boolean(on)]),
  );
}
const changed = (a: Map<string, boolean>, b: Map<string, boolean>) =>
  [...b].filter(([name, on]) => a.get(name) !== on).map(([name]) => name);

test('permission editor: Manage on one module changes only that module, with View its one prerequisite; the role stays', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${app}/team/${HANA}/security/permissions`);
  await expect(page.getByTestId('permissions-summary')).toContainText('Role: Staff');
  const grid = page.getByTestId('effective-permissions');
  await grid.getByRole('button', { name: 'Edit Permissions' }).click();
  await expect(grid.getByRole('checkbox', { name: 'Intake Forms: Manage' })).toBeEnabled();
  const before = await boxes(page);
  expect(before.get('Intake Forms: View')).toBe(true);
  expect(before.get('Payroll: View')).toBe(false);

  // A module that has View: Manage alone changes.
  await grid.getByRole('checkbox', { name: 'Intake Forms: Manage' }).check();
  expect(changed(before, await boxes(page))).toEqual(['Intake Forms: Manage']);
  // A module without View: View comes with Manage, and nothing else.
  await grid.getByRole('checkbox', { name: 'Payroll: Manage' }).check();
  expect(changed(before, await boxes(page)).sort()).toEqual(
    ['Intake Forms: Manage', 'Payroll: Manage', 'Payroll: View'].sort(),
  );
  // View off clears that module's other boxes, and only that module's.
  await grid.getByRole('checkbox', { name: 'Payroll: View' }).uncheck();
  expect(changed(before, await boxes(page))).toEqual(['Intake Forms: Manage']);

  await grid.getByRole('button', { name: 'Save Changes' }).click();
  await page
    .getByRole('dialog', { name: 'Give more than the role allows?' })
    .getByRole('button', { name: 'Save Anyway' })
    .click();
  await expect(page.getByTestId('permissions-result')).toHaveText('Permissions saved.');
  await expect(page.getByTestId('permissions-summary')).toContainText(
    'Role: Staff · 1 change for this person',
  );
  const changes = page.getByTestId('permission-changes').getByRole('listitem');
  await expect(changes).toHaveCount(1);
  await expect(changes.first()).toContainText('Intake Forms: Manage');
  await expect(changes.first()).toContainText('Added');

  // Back to the role, so the mock's member is as it was.
  await page
    .getByTestId('permission-changes')
    .getByRole('button', { name: 'Reset to Role' })
    .click();
  await expect(page.getByTestId('permissions-summary')).toContainText('No changes for this person');
});
