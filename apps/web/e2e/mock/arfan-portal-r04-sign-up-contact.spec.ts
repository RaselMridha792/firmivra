import { expect, type Page, test } from '@playwright/test';

// Client Portal Review 3 R04: a sign-up may be a Business client's contact person, so the queue
// says what each possible match shares, and Not a Match covers a phone or business contact match.
// In mock mode (playwright.mock.config.ts) as the Owner: Lee Roe matches CL-10005 by phone,
// Sam Poe matches CL-10003 by email. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const panel = (page: Page) => page.getByTestId('sign-up-panel');

async function review(page: Page, name: string, width = 1440) {
  await page.setViewportSize({ width, height: 1000 });
  await page.goto(app('/sign-ups'));
  await page.getByRole('button', { name: `Review ${name}'s request` }).click();
  await expect(panel(page).getByTestId('match-alert')).toBeVisible();
}

test('each possible match says what it shares with the sign-up', async ({ page }) => {
  await review(page, 'Lee Roe');
  await expect(panel(page)).toContainText('CL-10005 · Lee Roe · same phone number');
  await review(page, 'Sam Poe');
  await expect(panel(page)).toContainText('CL-10003 · Sam Poe · same email');
});

test('Not a Match names a phone or business contact match, with a reason', async ({ page }) => {
  await review(page, 'Lee Roe');
  await panel(page).getByRole('button', { name: 'Not a Match' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(
    'These records share a phone number or a business contact with Lee Roe but are not this person.',
  );
  await expect(dialog.getByRole('button', { name: 'Not a Match' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});

test('at phone width the match line fits without sideways scroll', async ({ page }) => {
  await review(page, 'Lee Roe', 390);
  await expect(panel(page)).toContainText('same phone number');
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});
