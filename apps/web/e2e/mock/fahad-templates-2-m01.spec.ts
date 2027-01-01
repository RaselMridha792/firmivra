import { expect, test, type Page } from '@playwright/test';

// Templates M01: one central library that says where each template is used. An Appointment,
// Invoice & Payment or Portal Message template opens the module where staff choose it with Use a
// Template, and its editor says where that is. Recent Uses opens the record a template was used on.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/templates`;
test.use({ viewport: { width: 1440, height: 1000 } });

const library = async (page: Page, slug: string) => {
  await page.goto(`${base}/library/${slug}`);
  await expect(page.getByTestId('library-page')).toBeVisible();
};

test('M01: a library row opens the module where the template is chosen, with the way back', async ({
  page,
}) => {
  for (const [slug, module, path] of [
    ['appointment', 'Appointments', '/calendar/new'],
    ['invoice-payment', 'Invoices', '/invoices'],
    ['portal-message', 'Messages', '/messages/new'],
    ['lead-follow-up', 'Leads', '/leads'],
  ] as const) {
    await library(page, slug);
    const open = page.getByRole('link', { name: new RegExp(`^Open in ${module} `) }).first();
    await expect(open).toBeVisible();
    const href = new URL((await open.getAttribute('href'))!, 'http://x');
    expect(href.pathname).toBe(path);
    // The page it opens offers Back to this library.
    expect(href.searchParams.get('from')).toContain(`/templates/library/${slug}`);
  }
  await open(page);
});

async function open(page: Page) {
  // It really opens: the appointment form, with Use a Template next to Confirmation message.
  await library(page, 'appointment');
  await page
    .getByRole('link', { name: /^Open in Appointments / })
    .first()
    .click();
  await expect(page).toHaveURL(/\/calendar\/new/);
  await expect(page.getByRole('button', { name: /Use a Template/ }).first()).toBeVisible();
}

test('M01: the editor says where it is used, and Recent Uses opens the record it was used on', async ({
  page,
}) => {
  await library(page, 'appointment');
  await page.getByTestId('template-link').first().click();
  const home = page.getByTestId('template-home');
  await expect(home).toContainText('Schedule Appointment');
  await expect(home.getByRole('link', { name: 'Open in Appointments' })).toBeVisible();

  // A message template used in a conversation: Used in Messages, and Open goes to that thread.
  await library(page, 'email');
  await page.getByRole('link', { name: 'Tax Season Reminder (2026)' }).first().click();
  const uses = page.getByTestId('recent-uses');
  await expect(uses).toContainText('Used in Messages');
  const link = uses.getByRole('link', { name: /^Open where version 1 was used/ });
  await expect(link).toHaveCount(1);
  await link.click();
  await expect(page).toHaveURL(/\/messages\?.*thread=0199b6e1-0000-7000-8000-000000000001/);
  // An editor without a module home shows no such section.
  await library(page, 'email');
  await page.getByRole('link', { name: 'Tax Season Reminder (2026)' }).first().click();
  await expect(page.getByTestId('recent-uses')).toBeVisible();
  await expect(page.getByTestId('template-home')).toHaveCount(0);
});
