import { expect, test } from '@playwright/test';

// Client Portal Review 3 R16: a client whose browser zone is not in the Timezone list (here
// Asia/Dhaka) sees that zone selected, not "Eastern Time (ET) (Firm)", since the times are shown
// in it. Mock mode, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const appointments = `http://portal.localhost:${port}/lvp/appointments`;

test.use({ timezoneId: 'Asia/Dhaka' });

test("the Timezone select shows the client's own zone", async ({ page }) => {
  await page.goto(appointments);
  const select = page.locator('#portal-timezone-select').first();
  await expect(select).toHaveValue('Asia/Dhaka', { timeout: 60_000 });
  await expect(select.locator('option:checked')).toHaveText('Dhaka (Asia/Dhaka)');

  // Choosing a listed zone still works and is kept after a reload.
  await select.selectOption('America/Chicago');
  await expect(select).toHaveValue('America/Chicago');
  await page.reload();
  await expect(page.locator('#portal-timezone-select').first()).toHaveValue('America/Chicago', {
    timeout: 60_000,
  });
});
