// Octavia's Leads Review 3, R2 13 and Red-N3 (Date Range): a reversed range is never applied and
// its panel stays open with "End date must be on or after the start date" under the end date,
// whatever closes it otherwise (its control, Escape, a click outside); the panel stays inside the
// window at every width. Mock mode, as the Owner. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const leads = `http://app.localhost:${port}/leads`;

const openPicker = async (page: Page) => {
  await page.goto(leads);
  await expect(page.getByRole('table', { name: 'Leads' }).locator('tbody tr').first()).toBeVisible({
    timeout: 60_000,
  });
  await page.getByLabel(/^Date range:/).click();
  const panel = page.getByTestId('leads-date-panel');
  await expect(panel).toBeVisible();
  return panel;
};

test('R2 13: a reversed range keeps the panel open with the message under the end date, and the last range stays', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const panel = await openPicker(page);
  const from = page.getByLabel('Date Range: From, start date');
  const to = page.getByLabel('Date Range: To, end date');
  await to.fill('2030-06-01');
  await expect(page.getByLabel('Date range: To 6/1/2030')).toBeVisible();
  await from.fill('2030-06-10');
  const alert = panel.getByRole('alert');
  await expect(alert).toHaveText('End date must be on or after the start date');

  // Under the end date: the message starts where the To field starts.
  const toBox = (await to.locator('xpath=ancestor::label[1]').boundingBox())!;
  const alertBox = (await alert.boundingBox())!;
  expect(Math.abs(alertBox.x - toBox.x)).toBeLessThanOrEqual(2);
  expect(alertBox.y).toBeGreaterThan(toBox.y + toBox.height - 1);

  // Nothing closes it while the range is reversed, and the focus goes back to the end date.
  await page.getByLabel('Date range: To 6/1/2030').click();
  await expect(panel).toBeVisible();
  await expect(to).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeVisible();
  await page.getByRole('heading', { level: 1 }).first().click();
  await expect(panel).toBeVisible();
  await expect(to).toBeFocused();
  // The range in force is still the last one applied.
  await expect(page.getByLabel('Date range: To 6/1/2030')).toBeVisible();
  await expect(page).not.toHaveURL(/from=/);

  // Fixed: applied, and now Escape closes it and gives the focus back to its control.
  await to.fill('2030-06-20');
  await expect(alert).toHaveCount(0);
  await expect(page.getByLabel('Date range: 6/10/2030 – 6/20/2030')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page.getByLabel('Date range: 6/10/2030 – 6/20/2030')).toBeFocused();
  // A click outside closes a valid one too.
  await page.getByLabel(/^Date range:/).click();
  await expect(panel).toBeVisible();
  await page.getByRole('heading', { level: 1 }).first().click();
  await expect(panel).toBeHidden();
});

for (const width of [1440, 1165, 768, 375]) {
  test(`Red-N3: at ${width} px the Date Range panel, its message and Done stay inside the window`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const panel = await openPicker(page);
    await page.getByLabel('Date Range: To, end date').fill('2030-06-01');
    await page.getByLabel('Date Range: From, start date').fill('2030-06-10');
    await expect(panel.getByRole('alert')).toBeVisible();
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await expect(panel.getByRole('button', { name: 'Done' })).toBeInViewport();
    await expect(panel.getByRole('alert')).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath(`leads-date-range-${width}.png`) });
  });
}

test('Red-N3: the pinned select, name and Actions cells take the row’s hover and selected colours', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1165, height: 900 });
  await page.goto(leads);
  const row = page.getByRole('table', { name: 'Leads' }).locator('tbody tr').first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  const bg = (cell: string) =>
    row.locator(`td:${cell}`).evaluate((td) => getComputedStyle(td).backgroundColor);
  const rowBg = () => row.evaluate((tr) => getComputedStyle(tr).backgroundColor);

  await row.locator('td:nth-child(3)').hover();
  const hovered = await rowBg();
  for (const cell of ['first-child', 'nth-child(2)', 'last-child']) {
    await expect.poll(() => bg(cell)).toBe(hovered);
  }
  await row.getByRole('checkbox').check();
  await page.mouse.move(0, 0);
  const selected = await rowBg();
  for (const cell of ['first-child', 'nth-child(2)', 'last-child']) {
    await expect.poll(() => bg(cell)).toBe(selected);
  }
  // Opaque: never see-through, so no text shows beneath Actions.
  expect(await bg('last-child')).not.toBe('rgba(0, 0, 0, 0)');
});
