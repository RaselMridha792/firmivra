// Octavia's Leads Review 3, Red-N1: the lead's next action sits at the top of every tab, next to
// its status and assigned staff: the action, its date and time with the firm's zone, its owner
// and overdue in red; with none, "No follow-up scheduled" and Add Follow-Up, which opens the
// follow-up form and sends nothing. Mock mode, as the Owner. Synthetic data only.
import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const lead = (n: number) =>
  `http://app.localhost:${port}/leads/0199c0c0-0a00-7000-8000-${String(n).padStart(12, '0')}`;

test('Red-N1: an overdue next action shows at the top of every tab, with its zone and owner', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  // Grace Pruitt: an email follow-up a day past due.
  await page.goto(lead(12));
  const panel = page.getByTestId('next-action-panel');
  await expect(panel).toBeVisible({ timeout: 60_000 });
  await expect(panel.getByTestId('next-action-what')).toHaveText('Email');
  const when = panel.getByTestId('next-action-when');
  await expect(when).toHaveText(
    /^Overdue: \w{3} \d{1,2}, \d{4} at \d{1,2}:\d{2} [AP]M [A-Z]{2,5}$/,
  );
  await expect(when).toHaveClass(/text-danger/);
  await expect(panel.getByTestId('next-action-owner')).toHaveText(/^Owner: \S/);
  // Near the status and the assigned staff, and on the other tabs too.
  const header = page.getByTestId('lead-name').locator('xpath=ancestor::div[3]');
  await expect(header.getByTestId('next-action-panel')).toBeVisible();
  for (const tab of ['tasks', 'activity']) {
    await page.goto(`${lead(12)}/${tab}`);
    await expect(page.getByTestId('next-action-panel')).toContainText('Overdue:', {
      timeout: 60_000,
    });
  }
  await page.goto(lead(12));
  await panel.screenshot({ path: test.info().outputPath('next-action-overdue.png') });
});

test('Red-N1: with nothing scheduled, Add Follow-Up opens the form and sends nothing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${lead(1)}/tasks`);
  const card = page.getByTestId('card-follow-up');
  const steps = card.getByTestId('follow-up-steps').getByRole('listitem');
  await expect(steps).toHaveCount(1, { timeout: 60_000 });
  await steps.first().getByRole('button', { name: 'Remove follow-up' }).click();
  await expect(card.getByText('Follow-up removed.')).toBeVisible();

  const panel = page.getByTestId('next-action-panel');
  await expect(panel.getByTestId('next-action-none')).toHaveText('No follow-up scheduled');
  await panel.getByRole('button', { name: 'Add Follow-Up' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add Follow-Up' });
  await expect(dialog).toContainText('Nothing is sent to the lead.');
  const form = dialog.getByTestId('card-follow-up');
  await form.getByLabel('Action Type').selectOption('CALL');
  await form.locator('#fu-date').fill('2031-01-05');
  await form.getByRole('button', { name: '+ Add Follow-Up' }).click();
  await expect(form.getByText('Follow-up added.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);

  await expect(panel.getByTestId('next-action-what')).toHaveText('Call');
  await expect(panel.getByTestId('next-action-when')).toHaveText(/^Jan 5, 2031 at /);
  await expect(panel.getByTestId('next-action-when')).not.toHaveClass(/text-danger/);
  await expect(panel.getByTestId('next-action-none')).toHaveCount(0);
});

test('Red-N1: a converted, lost or declined lead says Lead closed and offers no Add Follow-Up', async ({
  page,
}) => {
  // Rasel's #1943 review: the API refuses a follow-up on a closed lead, so the panel never offers
  // one. Kendra Gill (lost), Lena Brooks (converted), Jonah Yates (declined).
  for (const n of [6, 7, 8]) {
    await page.goto(lead(n));
    const panel = page.getByTestId('next-action-panel');
    await expect(panel.getByTestId('next-action-closed')).toHaveText(
      'Lead closed: no follow-ups run on it.',
      { timeout: 60_000 },
    );
    await expect(panel.getByRole('button', { name: 'Add Follow-Up' })).toHaveCount(0);
    await expect(panel.getByTestId('next-action-none')).toHaveCount(0);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByTestId('next-action-panel').screenshot({
    path: test.info().outputPath('next-action-closed.png'),
  });
});

test('Red-N1 at 375 px: the panel fits without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(lead(12));
  await expect(page.getByTestId('next-action-panel')).toBeVisible({ timeout: 60_000 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
});
