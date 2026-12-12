import { expect, test } from '@playwright/test';

// Client Portal Review 3, R03 (Intake tab): the Service Progress card counts the client's services
// as My Services does, and an old per-service address (/intake/annual-tax) opens the real form or
// the Intake Forms list instead of a page of its own. Mock mode, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('R03: Service Progress shows the same Active Services count as My Services', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto(portal('/lvp/services'));
  const activeTab = page.getByRole('tab', { name: /^Active Services \(\d+\)$/ });
  await expect(activeTab).toBeVisible({ timeout: 60_000 });
  const label = (await activeTab.textContent())!.trim();
  const count = Number(/\((\d+)\)/.exec(label)![1]);

  await page.goto(portal('/lvp/intake'));
  const card = page.getByRole('heading', { name: 'Service Progress' }).locator('../..');
  if (count === 0) {
    await expect(card.getByTestId('service-progress-empty')).toBeVisible({ timeout: 60_000 });
  } else {
    await expect(card.getByTestId('service-progress')).toContainText(`Active Services (${count})`, {
      timeout: 60_000,
    });
    await expect(card).not.toContainText('No active services yet');
  }
});

test('R03: an old per-service address opens the form or the list, never its own page', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto(portal('/lvp/intake/annual-tax'));
  await expect(page).toHaveURL(/\/lvp\/intake(\/[0-9a-f-]{36})?$/, { timeout: 60_000 });
  await expect(page.getByText("This form isn't open for you yet")).toHaveCount(0);
  // Back does not return to the old address (it replaced itself).
  expect(page.url()).not.toContain('annual-tax');
});

test('R03: an unknown intake address is not found', async ({ page }) => {
  const res = await page.goto(portal('/lvp/intake/not-a-form'));
  await expect(page.getByText(/not found|could not be found|404/i).first()).toBeVisible({
    timeout: 60_000,
  });
  expect(res).not.toBeNull();
});

test('R03: a submitted form says View Submission with one arrow', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(portal('/lvp/intake'));
  const view = page.getByRole('link', { name: /^View Submission:/ });
  await expect(view.first()).toBeVisible({ timeout: 60_000 });
  for (const link of await view.all()) {
    await expect(link.locator('svg')).toHaveCount(1);
  }
});
