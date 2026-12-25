import { type Page, expect, test } from '@playwright/test';

// Tax Planning Review 3 R03, the lead's live check (Dec 25), in mock mode as an Owner: the plan
// editor shows every time in the firm's time zone (the mock firm is in America/New_York), like
// the header, never in the zone of the device that opened it. The browser here is set to Dhaka,
// so a time in the device's zone would read differently and carry no Eastern zone name.
// Synthetic data only.
test.use({ timezoneId: 'Asia/Dhaka' });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/tax-planning`;
/** A moment as the firm shows it: "Dec 24, 2026, 12:36 PM EST". */
const FIRM_TIME = /^Saved \w{3} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M E[SD]T$/;

/** Every "h:mm AM/PM" shown in the plan editor, with the text around it. */
const timesShown = (page: Page) =>
  page.getByTestId('plan-editor').evaluate((root) => {
    const found: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent ?? '';
      if (/\d{1,2}:\d{2}\s?[AP]M/.test(text)) found.push(text.trim());
    }
    return found;
  });

async function openSeeded(page: Page) {
  await page.goto(`${base}/reports`);
  await page
    .getByTestId('tp-reports')
    .getByRole('link', { name: /^\d{4} Tax Plan$/ })
    .click();
  await expect(page.getByTestId('plan-editor')).toBeVisible({ timeout: 60_000 });
}

test('R03: the saved time and every other plan time are in the firm’s zone, not the device’s', async ({
  page,
}) => {
  await openSeeded(page);
  const saved = page.getByTestId('save-state');
  await expect(saved).toHaveAttribute('data-state', 'SAVED');
  await expect(saved).toHaveText(FIRM_TIME);
  // The device (Dhaka, UTC+6) would show a different hour and no Eastern zone name.
  const offset = await page.evaluate(() => new Date().getTimezoneOffset());
  expect(offset).toBe(-360);

  // Save a change: the new saved time is in the firm's zone too.
  await page.getByLabel('Plan Name').fill(`Fake R03 zone plan`);
  await page.getByRole('button', { name: 'Save as Draft' }).first().click();
  await expect(saved).toHaveAttribute('data-state', 'SAVED');
  await expect(saved).toHaveText(FIRM_TIME);

  // Review & Save: the history and versions name the firm's zone wherever a time is shown.
  await page
    .getByTestId('stepper')
    .getByRole('link', { name: /Review & Save/ })
    .click();
  await expect(page.getByTestId('step-review')).toBeVisible();
  await expect(page.getByTestId('plan-history')).toBeVisible();
  const times = await timesShown(page);
  expect(times.length).toBeGreaterThan(0);
  for (const t of times) expect(t, t).toMatch(/E[SD]T/);
});
