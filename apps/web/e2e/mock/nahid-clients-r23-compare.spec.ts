import { expect, type Page, test } from '@playwright/test';

// Clients Review 3 R23 (Sign-ups, Possible Match): the request beside each matching record, field
// by field, with Same on what matched; the next step in plain words; the record one click from a
// new tab in each decision, so the words typed there stay; and what became of each match once it
// is resolved. In mock mode (playwright.mock.config.ts) as the Owner, who sees the record's values
// in full (the API hides them in part for Staff). Lee Roe matches CL-10005 by phone, Sam Poe
// matches CL-10003 by email. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const panel = (page: Page) => page.getByTestId('sign-up-panel');
const shots = 'e2e/screenshots/nahid-clients-r23';

async function review(page: Page, name: string, width = 1440) {
  await page.setViewportSize({ width, height: 1000 });
  await page.goto(app('/sign-ups'));
  await page.getByRole('button', { name: `Review ${name}'s request` }).click();
  await expect(panel(page).getByTestId('match-alert')).toBeVisible({ timeout: 60_000 });
}

test('R23: a phone match side by side, the next step, a new tab that keeps the reason, and the result', async ({
  page,
}) => {
  await review(page, 'Lee Roe');
  const compare = panel(page).getByTestId('compare-CL-10005');
  const row = (label: string) => compare.getByRole('row', { name: new RegExp(`^${label}`) });
  await expect(compare.getByRole('columnheader')).toHaveText(['Field', 'This request', 'CL-10005']);
  await expect(row('Email')).toContainText('lee.roe@example.com');
  await expect(row('Email')).not.toContainText('Same');
  await expect(row('Phone')).toContainText('Same');
  await expect(row('Phone')).toContainText('(404) 555-0199');
  await expect(compare).toContainText('SSN, EIN and date of birth are never shown here.');
  await expect(panel(page).getByTestId('match-next-step')).toHaveText(
    'Next step: compare the details. If this is the same person, record the checks and link the record. If it is someone else, choose Approve as Separate Account or Not a Match.',
  );
  await panel(page)
    .getByTestId('match-alert')
    .screenshot({ path: `${shots}/compare-1440.png` });

  // Not a Match: the reason typed so far stays while the record opens in a new tab.
  await panel(page).getByRole('button', { name: 'Not a Match' }).click();
  const dialog = page.getByRole('dialog', { name: 'Not a Match' });
  const reason = dialog.getByLabel('Why they are not this person');
  await reason.fill('Different person at the same number (fake)');
  const [record] = await Promise.all([
    page.waitForEvent('popup'),
    dialog.getByRole('link', { name: /Open CL-10005 in a new tab/ }).click(),
  ]);
  await expect(record).toHaveURL(/\/clients\/00000000-0000-4000-a000-000000000405/);
  await record.close();
  await expect(dialog).toBeVisible();
  await expect(reason).toHaveValue('Different person at the same number (fake)');
  await page.screenshot({ path: `${shots}/not-a-match-dialog.png` });
  await dialog.getByRole('button', { name: 'Not a Match' }).click();
  await expect(dialog).toHaveCount(0);

  // After the decision the panel says what became of the record.
  await expect(panel(page).getByTestId('resolved-matches')).toHaveText(
    'CL-10005 · Lee Roe: Marked not this person',
  );
  await panel(page).screenshot({ path: `${shots}/resolved-1440.png` });
});

test('R23: an email match says Same on the email, and the next step is check and link', async ({
  page,
}) => {
  await review(page, 'Sam Poe');
  const compare = panel(page).getByTestId('compare-CL-10003');
  await expect(compare.getByRole('row', { name: /^Email/ })).toContainText('Same');
  await expect(panel(page).getByTestId('match-next-step')).toContainText(
    'this email is already on a client record, so it cannot become a second client',
  );
});

test('R23: the comparison fits a phone screen', async ({ page }) => {
  await review(page, 'Lee Roe', 390);
  const compare = panel(page).getByTestId('compare-CL-10005');
  await expect(compare).toBeVisible();
  const box = await compare.boundingBox();
  const alert = await panel(page).getByTestId('match-alert').boundingBox();
  expect(box && alert && box.x + box.width <= alert.x + alert.width + 1).toBe(true);
  await panel(page)
    .getByTestId('match-alert')
    .screenshot({ path: `${shots}/compare-390.png` });
});
