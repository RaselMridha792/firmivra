import { expect, test } from '@playwright/test';

// Tax Returns Review 3 Missing 05: an intake form sent from a tax return is linked to that return,
// and its first submission marks it received on the return, once: a correction (the next version)
// keeps the same day. In mock mode (playwright.mock.config.ts) as the Owner; the portal is another
// site there, so "autosubmit" in the subject stands for the client submitting at once (the API
// links and marks it on the real submit). Mock data lives in the page: client-side navigation
// only after the first load. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const season = String(new Date().getFullYear() - 1);
const FORM = 'Personal Tax Intake Form';

test('a form sent from a return is linked to it and received on it once', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  // The season before last: no intake yet, so the card offers Send an Intake Form.
  await page.goto(app(`/tax-returns?year=${String(Number(season) - 2)}`));
  await page
    .getByRole('row')
    .filter({ hasText: 'Robin Demo' })
    .getByTestId('return-link')
    .click({ timeout: 60_000 });
  await page.getByRole('tab', { name: 'Intake & Documents' }).click({ timeout: 60_000 });
  const returnId = new URL(page.url()).pathname.split('/')[2]!;
  const card = page.getByTestId('intake-form');
  const send = card.getByRole('link', { name: 'Send an Intake Form' });
  const href = new URL((await send.getAttribute('href'))!, app('/'));
  expect(href.searchParams.get('taxReturnId')).toBe(returnId);

  await send.click();
  await expect(page.getByTestId('send-recipient')).toContainText('Robin Demo', {
    timeout: 60_000,
  });
  await page.getByRole('combobox', { name: /Form \/ Template/ }).selectOption({ label: FORM });
  // The first way that reaches this client (the mock's Robin Demo has no email on file).
  await page.getByTestId('send-delivery').locator('input[type=radio]:enabled').first().check();
  await page.getByRole('textbox', { name: /^Subject/ }).fill('Your organizer autosubmit (fake)');
  await page.getByRole('textbox', { name: /^Message/ }).fill('Please fill this in (fake).');
  await page.getByRole('button', { name: 'Send Form' }).click();
  await expect(page.getByTestId('send-result')).toContainText('Form Sent');

  await page.getByTestId('back-to-origin').click();
  await expect(page).toHaveURL(new RegExp(`/tax-returns/${returnId}`));
  const linked = card.getByTestId('intake-return-link');
  await expect(linked).toHaveText(/^Received on this return [A-Z][a-z]{2} \d{1,2}, \d{4}$/, {
    timeout: 60_000,
  });
  await expect(card).toContainText('Submitted');
  const received = await linked.textContent();

  // A correction starts the next version: the return keeps the first submission's day.
  await card.getByRole('button', { name: 'Request Correction' }).click();
  await page
    .getByTestId('correction-dialog')
    .getByLabel('What to correct (the client sees this)')
    .fill('Please add the second W-2 (fake).');
  await page.getByRole('dialog').getByRole('button', { name: 'Send to Client' }).click();
  await expect(page.getByText('gets the form back with your note.')).toBeVisible();
  await expect(card).toContainText('Needs Correction');
  await expect(linked).toHaveText(received!);
});
