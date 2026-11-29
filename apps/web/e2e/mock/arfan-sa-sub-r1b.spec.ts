import { expect, test } from '@playwright/test';

// SA-SUB-R1b (Q34): "+n invited" beside the seats in use in Super Admin > Subscriptions, mock
// mode. People invited and not in yet show apart: they never count in the used seats or the
// percentage. Fixture: Coastal Advisory 15/14 with 2 invited; Blue Ridge 8/10 with none.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const admin = (path: string) => `http://admin.localhost:${port}${path}`;

test('the list shows open invitations apart from the seats in use', async ({ page }) => {
  await page.goto(admin('/subscriptions'));
  const coastal = page.getByRole('row', { name: /Sample Coastal Advisory/ });
  await expect(coastal.getByTestId('seats-invited')).toHaveText('+2 invited');
  // The percentage stays on the seats in use (15 of 14), not 17.
  await expect(coastal.getByText('107%', { exact: true })).toBeVisible();
  const blueRidge = page.getByRole('row', { name: /Sample Blue Ridge Tax/ });
  await expect(blueRidge.getByTestId('seats-invited')).toHaveCount(0);
});

test('the detail and Manage Seats show the same invited count', async ({ page }) => {
  await page.goto(admin('/subscriptions'));
  await page
    .getByRole('row', { name: /Sample Coastal Advisory/ })
    .getByTestId('open-subscription')
    .click();
  const panel = page.getByRole('dialog').or(page.getByRole('complementary')).last();
  await expect(panel.getByTestId('seats-invited').first()).toHaveText('+2 invited');

  await page.getByRole('button', { name: 'Manage Seats' }).click();
  const dialog = page.getByRole('dialog', { name: /Seats/ });
  await expect(dialog).toContainText('15 of 14 seats used');
  await expect(dialog.getByTestId('seats-invited')).toHaveText('+2 invited');
});
