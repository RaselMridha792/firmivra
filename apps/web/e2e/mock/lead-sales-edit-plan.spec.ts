import { expect, test, type Page } from '@playwright/test';

// Super Admin Edit Plan (Sales Center > Plans & Pricing > View Details > Edit Plan) in mock mode
// (playwright.mock.config.ts): the adminSales mock, signed in as the mock Super Admin. Each test
// opens a fresh page, so the plans start from the mock's prices.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const admin = (path: string) => `http://admin.localhost:${port}${path}`;

async function openEdit(page: Page, plan: string, name: string) {
  await page.goto(admin('/sales'));
  await page
    .getByTestId(`plan-${plan}`)
    .getByRole('button', { name: /View Details/ })
    .click();
  await page.getByRole('dialog', { name }).getByRole('button', { name: 'Edit Plan' }).click();
  const dialog = page.getByRole('dialog', { name: `Edit ${name}` });
  const field = (label: string) => dialog.getByLabel(label, { exact: true });
  const button = (label: string) => dialog.getByRole('button', { name: label, exact: true });
  await expect(field('Plan name')).toHaveValue(name);
  return { dialog, field, button };
}

test('Edit Plan saves the name, price and features, and the card shows them', async ({ page }) => {
  const { dialog, field, button } = await openEdit(page, 'TEAMFIRM', 'TeamFirm');
  await expect(field('Price per month ($)')).toHaveValue('199.00');
  await expect(field('Users included')).toHaveValue('5');
  await expect(field('Maximum users')).toHaveValue('10');

  await field('Plan name').fill('TeamFirm Plus');
  await field('Price per month ($)').fill('219');
  const lines = dialog.getByTestId('edit-plan-features').getByRole('listitem');
  const before = await lines.count();
  const second = await field('Feature 2').inputValue();
  // Saved lines move but have no Remove button; a new line has one.
  await button('Move feature 2 up').click();
  await expect(field('Feature 1')).toHaveValue(second);
  await expect(button('Remove feature 1')).toHaveCount(0);
  await button('Add Feature').click();
  await expect(lines).toHaveCount(before + 1);
  await field(`Feature ${before + 1}`).fill('Priority onboarding call');
  await expect(button(`Remove feature ${before + 1}`)).toBeVisible();
  await button('Save Plan').click();

  await expect(page.getByText('TeamFirm Plus was saved.')).toBeVisible();
  const card = page.getByTestId('plan-TEAMFIRM');
  await expect(card).toContainText('TeamFirm Plus');
  await expect(card).toContainText('$219');
  await card.getByRole('button', { name: /View Details/ }).click();
  const details = page.getByRole('dialog', { name: 'TeamFirm Plus' });
  await expect(details.getByText('Priority onboarding call')).toBeVisible();
  await expect(details.getByRole('listitem').first()).toHaveText(second);
});

test('Edit Plan shows each mistake next to its field and saves nothing', async ({ page }) => {
  const { dialog, field, button } = await openEdit(page, 'GROWFIRM', 'GrowFirm');
  await field('Price per month ($)').fill('49.999');
  await field('Users included').fill('two');
  await button('Save Plan').click();
  await expect(dialog.getByText('Enter the price in dollars and cents, like 59.00.')).toBeVisible();
  await expect(dialog.getByText('Enter a whole number of users.')).toBeVisible();

  await field('Price per month ($)').fill('499');
  await field('Users included').fill('25');
  await button('Save Plan').click();
  await expect(
    dialog.getByText('The maximum users must be at least the users included.'),
  ).toBeVisible();

  await field('Users included').fill('15');
  await field('Plan name').fill('');
  await button('Add Feature').click();
  await button('Save Plan').click();
  await expect(dialog.getByText('Enter the plan name.')).toBeVisible();
  await expect(dialog.getByText('Enter the feature, or remove the line.')).toBeVisible();

  await button('Cancel').click();
  await expect(page.getByTestId('plan-GROWFIRM')).toContainText('GrowFirm');
  await expect(page.getByTestId('plan-GROWFIRM')).toContainText('$499');
});
