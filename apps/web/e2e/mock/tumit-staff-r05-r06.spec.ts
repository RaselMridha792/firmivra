import { expect, type Page, test } from '@playwright/test';

// Staff Management Review 3, R05 and R06 in mock mode (playwright.mock.config.ts), signed in as
// the Owner. R05: the profile photo on My Profile (their own) and Edit Staff (someone they may
// edit): JPG, PNG or WebP up to 5 MB, initials when there is none, replace and remove, and the
// directory shows the same photo. R06: the Workload Limit switch beside Maximum Active Clients,
// apart from "Can receive new client assignments"; on needs a maximum. The mock keeps its data in
// the page's memory, so a test moves between screens by the app's own links. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const HANA = '0199c0a0-0a00-7000-8000-000000000006';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const png = (name = 'fake-photo.png') => ({ name, mimeType: 'image/png', buffer: PNG });

const desktop = (page: Page) => page.setViewportSize({ width: 1440, height: 1000 });
const phone = (page: Page) => page.setViewportSize({ width: 390, height: 844 });
const photo = (page: Page) => page.getByTestId('staff-photo');
const picture = (page: Page) => page.getByTestId('staff-photo-image');
const chooser = (page: Page) => page.getByLabel('Profile photo file');
const limit = (page: Page) => page.getByRole('switch', { name: 'Workload Limit' });

async function openHana(page: Page) {
  await page.goto(app(`/team/${HANA}`));
  await expect(page.getByLabel('First Name *')).toHaveValue('Hana', { timeout: 60_000 });
}
async function openMyProfile(page: Page) {
  await page.goto(app('/profile'));
  await expect(page.getByTestId('my-employment')).toBeVisible({ timeout: 60_000 });
}
const noSidewaysScroll = async (page: Page) => {
  const [scroll, inner] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  expect(scroll).toBeLessThanOrEqual(inner);
};

test('R05 My Profile: initials, then a photo added, replaced and removed', async ({ page }) => {
  await desktop(page);
  await openMyProfile(page);
  // No photo yet: the initials, and one button to add one.
  await expect(picture(page)).toHaveAttribute('data-has-photo', 'false');
  await expect(picture(page).locator('img')).toHaveCount(0);
  await expect(picture(page)).toContainText('MO');
  await expect(photo(page)).toContainText(
    'JPG, PNG or WebP, up to 5 MB. Shown as it is, without cropping.',
  );
  await expect(photo(page).getByRole('button', { name: 'Remove Photo' })).toHaveCount(0);

  await chooser(page).setInputFiles(png());
  await expect(page.getByTestId('staff-photo-saved')).toHaveText('Photo saved.');
  await expect(picture(page)).toHaveAttribute('data-has-photo', 'true');
  await expect(picture(page).locator('img')).toHaveCount(1);

  // With a photo: Change Photo replaces it, Remove Photo brings the initials back.
  await expect(photo(page).getByRole('button', { name: 'Change Photo' })).toBeVisible();
  await chooser(page).setInputFiles(png('fake-photo-2.png'));
  await expect(page.getByTestId('staff-photo-saved')).toHaveText('Photo saved.');
  await photo(page).getByRole('button', { name: 'Remove Photo' }).click();
  await expect(page.getByTestId('staff-photo-saved')).toHaveText('Photo removed.');
  await expect(picture(page)).toHaveAttribute('data-has-photo', 'false');
  await expect(photo(page).getByRole('button', { name: 'Upload Photo' })).toBeVisible();
});

test('R05: a wrong type or a file over 5 MB is refused before it is sent', async ({ page }) => {
  await desktop(page);
  await openMyProfile(page);
  await chooser(page).setInputFiles({
    name: 'fake.gif',
    mimeType: 'image/gif',
    buffer: Buffer.from('GIF89a'),
  });
  await expect(page.getByTestId('staff-photo-error')).toHaveText(
    'Choose a JPG, PNG or WebP image.',
  );
  await chooser(page).setInputFiles({
    name: 'fake-large.png',
    mimeType: 'image/png',
    buffer: Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]),
  });
  await expect(page.getByTestId('staff-photo-error')).toHaveText(
    'This photo is larger than 5 MB. Choose a smaller one.',
  );
  await expect(picture(page)).toHaveAttribute('data-has-photo', 'false');
  // A good file after a refusal still goes up.
  await chooser(page).setInputFiles(png());
  await expect(page.getByTestId('staff-photo-saved')).toHaveText('Photo saved.');
});

test("R05 Edit Staff: an Owner changes another member's photo, and the directory shows it", async ({
  page,
}) => {
  await desktop(page);
  await openHana(page);
  const card = page.getByTestId('staff-profile');
  await expect(picture(page)).toHaveAttribute('data-has-photo', 'false');
  await expect(card.locator('img')).toHaveCount(0);
  // The photo saves by itself: the form's unsaved edits stay as typed.
  await page.getByLabel('Employee ID').fill('EMP-R05');
  await chooser(page).setInputFiles(png());
  await expect(page.getByTestId('staff-photo-saved')).toHaveText('Photo saved.');
  await expect(picture(page).locator('img')).toHaveCount(1);
  await expect(card.locator('img')).toHaveCount(1);
  await expect(page.getByLabel('Employee ID')).toHaveValue('EMP-R05');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByTestId('edit-saved')).toHaveText('Changes saved for Hana Kim.');
  await expect(picture(page).locator('img')).toHaveCount(1);

  // The Staff Directory row shows the same photo; the others keep their initials.
  // The save's own refresh can swallow a click made in the same moment: go until it lands.
  await expect(async () => {
    await page
      .getByTestId('sidebar-menu')
      .getByRole('link', { name: 'Staff Management', exact: true })
      .click();
    await expect(page.getByTestId('kpi-total')).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 60_000 });
  await page.getByTestId('kpi-total').click();
  await expect(page).toHaveURL(app('/team/directory'), { timeout: 30_000 });
  const row = page.getByRole('row').filter({ hasText: 'Hana Kim' });
  await expect(row.locator('img')).toHaveCount(1, { timeout: 30_000 });
  await expect(
    page.getByRole('row').filter({ hasText: 'Rosa Delgado' }).locator('img'),
  ).toHaveCount(0);
});

test('R05 at 390 px: the photo control fits on both screens', async ({ page }) => {
  await phone(page);
  await openMyProfile(page);
  await expect(photo(page).getByRole('button', { name: 'Upload Photo' })).toBeVisible();
  await chooser(page).setInputFiles(png());
  await expect(photo(page).getByRole('button', { name: 'Remove Photo' })).toBeVisible();
  await noSidewaysScroll(page);
  await openHana(page);
  await expect(photo(page).getByRole('button', { name: 'Upload Photo' })).toBeVisible();
  await expect(limit(page)).toBeVisible();
});

test('R06 Edit Staff: the switch turns off and on, apart from receiving new clients', async ({
  page,
}) => {
  await desktop(page);
  await openHana(page);
  const max = page.getByLabel('Maximum Active Clients (Optional)');
  const receives = page.getByLabel('Can receive new client assignments');
  const state = page.getByTestId('workload-limit-state');
  const note = page.getByTestId('workload-limit-note');
  // Hana has a maximum of 40 with the limit on.
  await expect(max).toHaveValue('40');
  await expect(limit(page)).toBeChecked();
  await expect(state).toHaveText('On');
  await expect(note).toHaveText(
    'On: going over the maximum warns whoever assigns the client. It never blocks.',
  );
  await expect(receives).toBeChecked();

  // Off: the number stays, and receiving new clients is untouched.
  await limit(page).click();
  await expect(state).toHaveText('Off');
  await expect(note).toHaveText('Off: no warning and no block, whatever the maximum says.');
  await expect(receives).toBeChecked();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByTestId('edit-saved')).toHaveText('Changes saved for Hana Kim.');
  await expect(limit(page)).not.toBeChecked();
  await expect(max).toHaveValue('40');
  await expect(receives).toBeChecked();

  // Receiving new clients changes without the switch, and back on with the saved maximum.
  await receives.uncheck();
  await expect(limit(page)).not.toBeChecked();
  await limit(page).click();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByTestId('edit-saved')).toHaveText('Changes saved for Hana Kim.');
  await expect(limit(page)).toBeChecked();
  await expect(receives).not.toBeChecked();
});

test('R06 Edit Staff: on needs a maximum', async ({ page }) => {
  await desktop(page);
  await openHana(page);
  const max = page.getByLabel('Maximum Active Clients (Optional)');
  await max.fill('');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(
    page.getByText('Enter the maximum active clients, or turn the workload limit off.'),
  ).toBeVisible();
  await expect(page.getByTestId('edit-saved')).toHaveCount(0);
  // Either fix saves: a number, or the switch off.
  await limit(page).click();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByTestId('edit-saved')).toHaveText('Changes saved for Hana Kim.');
  await expect(limit(page)).not.toBeChecked();
  await expect(max).toHaveValue('');
});

test('R06: My Profile shows the switch, and Create Staff starts with it off', async ({ page }) => {
  await desktop(page);
  await openMyProfile(page);
  const mine = page.getByTestId('my-employment');
  await expect(mine).toContainText('Workload limit');
  await expect(mine).toContainText('On (warns, never blocks)');
  await expect(mine).toContainText('New client assignments');

  await page.goto(app('/team/new/details'));
  await expect(limit(page)).not.toBeChecked({ timeout: 60_000 });
  await expect(page.getByTestId('workload-limit-state')).toHaveText('Off');
  await expect(page.getByLabel('Can receive new client assignments')).toBeChecked();
});
