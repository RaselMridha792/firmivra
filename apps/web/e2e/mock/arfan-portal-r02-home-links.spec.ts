import { expect, test } from '@playwright/test';

// Client Portal Review 3, R02 (links): Home's and the Intake tab's prompts open the exact thing. Book Appointment and
// Schedule Now open booking at once; View Appointment opens that appointment; Get Started opens
// the open form the firm sent. Mock mode, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('R02: Schedule an Appointment opens booking; a reload leaves it closed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/home'));
  const book = page.getByRole('link', { name: /^Schedule an Appointment/ });
  await expect(book).toHaveAttribute('href', '/lvp/appointments?book=new', { timeout: 60_000 });
  await book.click();
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 60_000 });
  // The address drops ?book= so a reload does not open booking again.
  await expect(page).toHaveURL(/\/lvp\/appointments$/);
  await page.reload();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('R02: the appointment card links to that appointment, or to booking', async ({ page }) => {
  await page.goto(portal('/lvp/home'));
  const view = page.getByRole('link', { name: /View Appointment|Schedule Now/ }).first();
  await expect(view).toBeVisible({ timeout: 60_000 });
  const href = (await view.getAttribute('href')) ?? '';
  expect(href).toMatch(/^\/lvp\/appointments\?(action=view&id=[0-9a-f-]{36}|book=new)$/);
});

test('R02: Get Started opens the open form, not the list', async ({ page }) => {
  await page.goto(portal('/lvp/intake'));
  const sent = page.getByTestId('sent-intakes');
  const start = page.getByRole('link', { name: /Get Started/ });
  await expect(start).toBeVisible({ timeout: 60_000 });
  // The list of sent forms loads after the page: wait for it, then compare the two links.
  const openForm = sent.getByRole('link', { name: /^(Start|Continue|Fix and Resubmit): / }).first();
  await expect(openForm).toBeVisible();
  await expect(start).toHaveAttribute('href', (await openForm.getAttribute('href')) ?? '');
});
