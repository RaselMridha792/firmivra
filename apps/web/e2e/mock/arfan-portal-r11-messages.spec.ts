// Client Portal Review 3 R11: Messages has Clear filters and says when a filter hides every
// conversation; a message notification's link opens that conversation; a reminder without a time
// asks for one in plain words. Mock mode, as the client. Synthetic data.
import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
/** The mock's "Tax Return Update" thread (src/mocks/messages.ts, the fifth). */
const THREAD = '0199b6e1-0000-7000-8000-000000000005';

test('a search with no match says so, and Clear filters brings the list back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/messages'));
  await expect(page.getByRole('button', { name: /View Tax Return Update/ })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(0);
  await page.getByLabel('Search').fill('zzz no such message');
  await expect(page.getByText('No messages match')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByLabel('Search')).toHaveValue('');
  await expect(page.getByRole('button', { name: /View Tax Return Update/ })).toBeVisible();
});

test("a notification's link opens that conversation", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal(`/lvp/messages?thread=${THREAD}`));
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Your return is in review', { timeout: 60_000 });
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(portal('/lvp/messages'));
});

test('a reminder without a time asks for one in plain words', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/messages'));
  await page.getByPlaceholder('Add a note...').fill('Call about the 1099 (synthetic)');
  await page.getByLabel('Set as reminder').check();
  // The mock's note may already have a time: clear it.
  await page.getByLabel('Remind me on').fill('');
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText('Pick the date and time for your reminder')).toBeVisible();
  await expect(page.getByText(/Invalid ISO datetime/)).toHaveCount(0);
});

const pdf = {
  name: 'Synthetic_W-2.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4 synthetic'),
};

test('a reply takes a secure file: uploaded, listed, removable, then sent with the reply', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal(`/lvp/messages?thread=${THREAD}`));
  const dialog = page.getByRole('dialog');
  const attach = dialog.getByTestId('attach-files');
  await expect(attach.getByRole('button', { name: 'Attach Files' })).toBeEnabled({
    timeout: 60_000,
  });
  await expect(attach).toContainText('checked for viruses and kept in My Documents');
  await attach.locator('input[type=file]').setInputFiles(pdf);
  const listed = attach.getByRole('list', { name: 'Attached files' });
  await expect(listed).toContainText('Synthetic_W-2.pdf', { timeout: 30_000 });
  await attach.getByRole('button', { name: 'Remove Synthetic_W-2.pdf' }).click();
  await expect(listed).toHaveCount(0);
  await attach.locator('input[type=file]').setInputFiles(pdf);
  await expect(attach.getByRole('list', { name: 'Attached files' })).toContainText(
    'Synthetic_W-2.pdf',
    { timeout: 30_000 },
  );
  await dialog.getByLabel('Reply').fill('Here is my W-2 (synthetic)');
  await dialog.getByRole('button', { name: 'Send Reply' }).click();
  await expect(dialog.getByLabel('Reply')).toHaveValue('', { timeout: 30_000 });
  await expect(attach.getByRole('list', { name: 'Attached files' })).toHaveCount(0);
  await expect(dialog.getByRole('list', { name: 'Conversation' })).toContainText(
    'Synthetic_W-2.pdf',
  );
});

test('an unsent reply is kept when the conversation is closed and opened again', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal(`/lvp/messages?thread=${THREAD}`));
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Reply').fill('Half-written reply (synthetic)', { timeout: 60_000 });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // A new page load, as after a reload or coming back from another tab of the portal.
  await page.goto(portal(`/lvp/messages?thread=${THREAD}`));
  const again = page.getByRole('dialog');
  await expect(again.getByLabel('Reply')).toHaveValue('Half-written reply (synthetic)', {
    timeout: 30_000,
  });
  await expect(again.getByText('Your unsent reply was kept.')).toBeVisible();
});

test('the composer fits a 390 px phone with no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal(`/lvp/messages?thread=${THREAD}`));
  await expect(page.getByRole('dialog').getByTestId('attach-files')).toBeVisible({
    timeout: 60_000,
  });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('a reminder time typed straight through lands in the time, not the year', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/messages'));
  await page.getByPlaceholder('Add a note...').fill('Call about the 1099 (synthetic)');
  await page.getByLabel('Set as reminder').check();
  const at = page.getByLabel('Remind me on');
  // The year stops at four digits, and the picker offers nothing before now.
  await expect(at).toHaveAttribute('max', '9999-12-30T23:59');
  await expect(at).toHaveAttribute('min', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  await at.fill('');
  await at.focus();
  await page.keyboard.type('121520990326P');
  await expect(at).toHaveValue('2099-12-15T15:26');
});

test('a reminder time in the past is asked for in plain words', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/messages'));
  await page.getByPlaceholder('Add a note...').fill('Call about the 1099 (synthetic)');
  await page.getByLabel('Set as reminder').check();
  await page.getByLabel('Remind me on').fill('2020-01-01T09:00');
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText('Pick a reminder time in the future')).toBeVisible();
  await expect(page.getByText(/Invalid ISO datetime/)).toHaveCount(0);
});

/** The unsent messages this browser tab keeps. */
const keptDrafts = (page: Page) =>
  page.evaluate(
    () =>
      Object.keys(sessionStorage).filter((k) => k.startsWith('firmivra.portal.message-draft.'))
        .length,
  );

test('a reply that could not be sent stays, survives closing, and sends on the next try', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal(`/lvp/messages?thread=${THREAD}`));
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Reply').fill('Reply that fails once (synthetic)', { timeout: 60_000 });
  await page.evaluate(() => sessionStorage.setItem('fv-mock-fail', 'myMessages.reply'));
  await dialog.getByRole('button', { name: 'Send Reply' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Your reply is still here.');
  await expect(dialog.getByLabel('Reply')).toHaveValue('Reply that fails once (synthetic)');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => sessionStorage.removeItem('fv-mock-fail'));
  await page.getByRole('button', { name: /View Tax Return Update/ }).click();
  await expect(dialog.getByLabel('Reply')).toHaveValue('Reply that fails once (synthetic)');
  await dialog.getByRole('button', { name: 'Send Reply' }).click();
  await expect(dialog.getByRole('list', { name: 'Conversation' })).toContainText(
    'Reply that fails once (synthetic)',
  );
  await expect.poll(() => keptDrafts(page)).toBe(0);
});

test('a Contact Support message the client changed is kept; an untouched one is not', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/messages?support=1&page=Home'));
  const dialog = page.getByRole('dialog', { name: 'Contact Support' });
  await expect(dialog.getByLabel('Subject')).toHaveValue('Help with Home', { timeout: 60_000 });
  expect(await keptDrafts(page)).toBe(0);
  await dialog.getByLabel('Message').fill('I cannot find my report (synthetic)');
  await expect.poll(() => keptDrafts(page)).toBe(1);
  await page.reload();
  await expect(dialog.getByLabel('Message')).toHaveValue('I cannot find my report (synthetic)', {
    timeout: 60_000,
  });
  await expect(dialog.getByText('Your unsent message was kept.')).toBeVisible();
  // Another page's message starts from its own words, not from this one's.
  await page.goto(portal('/lvp/messages?support=1&page=Tax+Returns'));
  await expect(dialog.getByLabel('Subject')).toHaveValue('Help with Tax Returns', {
    timeout: 60_000,
  });
  await expect(dialog.getByLabel('Message')).not.toHaveValue(/my report/);
});

test('Log Out leaves no unsent message for the next person on this tab', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal(`/lvp/messages?thread=${THREAD}`));
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Reply').fill('Private words (synthetic)', { timeout: 60_000 });
  await expect.poll(() => keptDrafts(page)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Log Out' })
    .click();
  await expect(page).toHaveURL(/\/lvp\/sign-in/, { timeout: 60_000 });
  expect(await keptDrafts(page)).toBe(0);
});

test('the filters go by who wrote in the conversation, and the list goes past 100', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal(`/lvp/messages?thread=${THREAD}`));
  const dialog = page.getByRole('dialog');
  // The firm started this one; once the client answers, it is under Messages I Sent too.
  await dialog.getByLabel('Reply').fill('Thank you (synthetic)', { timeout: 60_000 });
  await dialog.getByRole('button', { name: 'Send Reply' }).click();
  await expect(dialog.getByLabel('Reply')).toHaveValue('');
  await page.keyboard.press('Escape');
  const row = page.getByRole('button', { name: /View Tax Return Update/ });
  await page.getByRole('button', { name: 'Messages I Sent' }).click();
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: /^Messages from / }).click();
  await expect(row).toBeVisible();
  // More than 100 conversations: a page past the first 100 rows has its own.
  await page.evaluate(() => sessionStorage.setItem('firmivra-mock:portal-messages', 'many'));
  await page.goto(portal('/lvp/messages?page=12'));
  await expect(page.getByText(/^Older conversation 1[01]\d$/).first()).toBeVisible({
    timeout: 60_000,
  });
});
