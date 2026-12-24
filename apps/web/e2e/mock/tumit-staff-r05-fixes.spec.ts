import { expect, type Page, test } from '@playwright/test';

// Staff Management Review 3, R05: what the live check found, in mock mode
// (playwright.mock.config.ts), signed in as the Owner, at 1165 px wide unless a test says
// otherwise. (1) A staff photo shows in the Staff Directory. (2) A file that is not an image
// inside is refused under the photo field in its own words. (3) Someone with no job title or
// department can still be edited. (4) The problem-rows file keeps the email the file had.
// (5) A long name, job title or department keeps Status, Last Login and the actions on the table.
// The mock keeps its data in the page's memory, so a test moves between screens by the app's own
// links. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const HANA = '0199c0a0-0a00-7000-8000-000000000006';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
// The mock never sees a file's bytes: this name stands for a text file renamed .png.
const TEXT_AS_PNG = {
  name: 'not-an-image.png',
  mimeType: 'image/png',
  buffer: Buffer.from('This is a plain text file, not a picture.\n'),
};
const LONG_FIRST = 'Maximiliana-Alexandrina';
const LONG_LAST = 'Featherstonehaugh-Cholmondeley-Warrington';
const LONG_NAME = `${LONG_FIRST} ${LONG_LAST}`;
const LONG_TITLE =
  'Senior Payroll, Bookkeeping and Multi-State Sales Tax Compliance Specialist for Restaurants';
const CSV = [
  'First Name,Last Name,Work Email,Role,Department',
  `${LONG_FIRST},${LONG_LAST},fake.long.name@example.test,Staff,Tax`,
  'Ben,Cole,not-an-email,Staff,Tax',
].join('\n');

const laptop = (page: Page) => page.setViewportSize({ width: 1165, height: 900 });
const phone = (page: Page) => page.setViewportSize({ width: 390, height: 844 });
const chooser = (page: Page) => page.getByLabel('Profile photo file');
const picture = (page: Page) => page.getByTestId('staff-photo-image');
const saveChanges = (page: Page) => page.getByRole('button', { name: 'Save Changes' });
const rowOf = (page: Page, name: string) =>
  page.getByTestId('staff-directory').getByRole('row').filter({ hasText: name });

async function openHana(page: Page) {
  await page.goto(app(`/team/${HANA}`));
  await expect(page.getByLabel('First Name *')).toHaveValue('Hana', { timeout: 60_000 });
}
/** The directory's own page, by the app's links (a reload would empty the mock's memory). */
async function openDirectory(page: Page) {
  // A save's own refresh can swallow a click made in the same moment: go until it lands.
  await expect(async () => {
    await page
      .getByTestId('sidebar-menu')
      .getByRole('link', { name: 'Staff Management', exact: true })
      .click();
    await expect(page.getByTestId('kpi-total')).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 60_000 });
  await page.getByTestId('kpi-total').click();
  await expect(page).toHaveURL(app('/team/directory'), { timeout: 30_000 });
  await expect(rowOf(page, 'Hana Kim')).toBeVisible({ timeout: 30_000 });
}
/** Uploads the two-row file and imports its one good row; ends on the results. */
async function importFile(page: Page) {
  await page.goto(app('/team/import'));
  await page.locator('input[type=file]').setInputFiles({
    name: 'staff.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(CSV),
  });
  await page
    .getByTestId('import-map')
    .getByRole('button', { name: 'Validate & Preview' })
    .click({ timeout: 60_000 });
  const preview = page.getByTestId('import-preview');
  await expect(preview).toContainText('1Rows with errors');
  await preview.getByRole('button', { name: 'Import 1 Staff' }).click();
  await expect(page.getByTestId('import-outcomes')).toContainText('1Created');
}
/** The directory table shows whole: nothing of it is scrolled out of its frame to the right. */
async function tableFits(page: Page) {
  const frame = page.getByTestId('staff-directory').locator('div.overflow-x-auto');
  const [scroll, client] = await frame.evaluate((el) => [el.scrollWidth, el.clientWidth]);
  expect(scroll).toBeLessThanOrEqual(client);
}

test('R05 fix 1: the photo shows in the Staff Directory at 1165 px', async ({ page }) => {
  await laptop(page);
  await openHana(page);
  await chooser(page).setInputFiles({ name: 'fake-photo.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByTestId('staff-photo-saved')).toHaveText('Photo saved.');
  await openDirectory(page);

  const img = rowOf(page, 'Hana Kim').getByTestId('staff-name').locator('img');
  await expect(img).toBeVisible();
  const box = await img.boundingBox();
  // The kit's md avatar: 32 px each way, never squeezed by the name beside it.
  expect(box?.width).toBe(32);
  expect(box?.height).toBe(32);
  // The initials keep the same room.
  const initials = await rowOf(page, 'Rosa Delgado')
    .getByTestId('staff-name')
    .locator('[role="img"]')
    .boundingBox();
  expect(initials?.width).toBe(32);
});

test('R05 fix 2: a text file renamed .png is refused under the photo field', async ({ page }) => {
  await laptop(page);
  await openHana(page);
  await chooser(page).setInputFiles(TEXT_AS_PNG);
  const error = page.getByTestId('staff-photo-error');
  await expect(error).toHaveText('Choose a JPG, PNG or WebP image.');
  // The message belongs to the photo field, and nothing speaks of other highlighted fields.
  await expect(page.getByTestId('staff-photo')).toContainText('Choose a JPG, PNG or WebP image.');
  await expect(chooser(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(chooser(page)).toHaveAttribute(
    'aria-describedby',
    (await error.getAttribute('id'))!,
  );
  await expect(page.getByText('Check the highlighted fields')).toHaveCount(0);
  await expect(picture(page)).toHaveAttribute('data-has-photo', 'false');
  // A real image after the refusal goes up, and the message goes away.
  await chooser(page).setInputFiles({ name: 'fake-photo.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByTestId('staff-photo-saved')).toHaveText('Photo saved.');
  await expect(error).toHaveCount(0);

  // My Profile says the same about the same file.
  await page.goto(app('/profile'));
  await expect(page.getByTestId('my-employment')).toBeVisible({ timeout: 60_000 });
  await chooser(page).setInputFiles(TEXT_AS_PNG);
  await expect(page.getByTestId('staff-photo-error')).toHaveText(
    'Choose a JPG, PNG or WebP image.',
  );
  await expect(picture(page)).toHaveAttribute('data-has-photo', 'false');
});

test('R05 fix 2 at 390 px: the refusal fits under the photo field', async ({ page }) => {
  await phone(page);
  await openHana(page);
  await chooser(page).setInputFiles(TEXT_AS_PNG);
  await expect(page.getByTestId('staff-photo-error')).toHaveText(
    'Choose a JPG, PNG or WebP image.',
  );
  const [scroll, inner] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  expect(scroll).toBeLessThanOrEqual(inner);
});

test('R05 fixes 3 and 4: an imported person with no job title or department can be edited; the problem rows keep the email', async ({
  page,
}) => {
  await laptop(page);
  await importFile(page);

  // Fix 4: the skipped row's own email is in the file, as the file had it.
  const link = page.getByRole('link', { name: 'Download Problem Rows' });
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const file = Buffer.concat(chunks).toString('utf8');
  expect(file).toContain('row,email,outcome,error');
  expect(file).toContain('2,not-an-email,Skipped,Enter a valid work email');

  // Fix 3: the imported person has no job title and no department.
  await page.getByRole('link', { name: 'Go to Staff Management' }).click();
  await page.getByLabel('Search staff').fill('Featherstonehaugh');
  await rowOf(page, LONG_LAST).getByTestId('staff-name').click();
  await expect(page.getByLabel('First Name *')).toHaveValue(LONG_FIRST, { timeout: 60_000 });
  await expect(page.getByLabel('Job Title *')).toHaveValue('');
  // A workload change alone saves; neither empty field is asked for.
  await page.getByLabel('Maximum Active Clients (Optional)').fill('25');
  await saveChanges(page).click();
  await expect(page.getByTestId('edit-saved')).toHaveText(`Changes saved for ${LONG_NAME}.`);
  await expect(page.getByText('Enter or choose a job title.')).toHaveCount(0);
  await expect(page.getByText('Choose at least one department.')).toHaveCount(0);
  await expect(page.getByLabel('Maximum Active Clients (Optional)')).toHaveValue('25');
  // A job title given now is saved too, and still without a department.
  await page.getByLabel('Job Title *').fill('Fake Tax Associate');
  await saveChanges(page).click();
  await expect(page.getByTestId('edit-saved')).toHaveText(`Changes saved for ${LONG_NAME}.`);
  await expect(page.getByLabel('Job Title *')).toHaveValue('Fake Tax Associate');
});

test('R05 fix 3: taking away a job title that was there is still refused, on its field', async ({
  page,
}) => {
  await laptop(page);
  await openHana(page);
  await page.getByLabel('Job Title *').fill('');
  await saveChanges(page).click();
  await expect(page.getByText('Enter or choose a job title.')).toBeVisible();
  await expect(page.getByLabel('Job Title *')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByTestId('edit-saved')).toHaveCount(0);
});

test('R05 fix 5: long names, job titles and departments keep the table inside 1165 px', async ({
  page,
}) => {
  await laptop(page);
  await importFile(page);
  await page.getByRole('link', { name: 'Go to Staff Management' }).click();
  // Hana gets a long job title and every department.
  await page.getByLabel('Search staff').fill('Hana');
  await rowOf(page, 'Hana Kim').getByTestId('staff-name').click();
  await expect(page.getByLabel('First Name *')).toHaveValue('Hana', { timeout: 60_000 });
  await page.getByLabel('Job Title *').fill(LONG_TITLE);
  await page.getByRole('button', { name: /^Department\(s\) \*/ }).click();
  const options = page.getByRole('group', { name: 'Department(s) *' }).getByRole('checkbox');
  for (const option of await options.all()) await option.check();
  await saveChanges(page).click();
  await expect(page.getByTestId('edit-saved')).toHaveText('Changes saved for Hana Kim.');
  await openDirectory(page);

  // The long values wrap in their cells and can be read whole on hover.
  const hana = rowOf(page, 'Hana Kim');
  await expect(hana.getByTestId('staff-job-title')).toHaveAttribute('title', LONG_TITLE);
  const departments = hana.getByTestId('staff-department');
  await expect(departments).toHaveAttribute('title', /Tax, .*Payroll|Payroll, .*Tax/);
  const long = rowOf(page, LONG_LAST);
  await expect(long.getByTestId('staff-name')).toHaveAttribute('title', LONG_NAME);

  // Status, Last Login and the actions of both rows are on the table, inside the window.
  await tableFits(page);
  for (const row of [hana, long]) {
    await expect(row.getByTestId('staff-status')).toBeInViewport({ ratio: 1 });
    const actions = row.getByRole('button', { name: /^Actions for / });
    await expect(actions).toBeInViewport({ ratio: 1 });
    const box = await actions.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(1165);
  }
});
