import { expect, type Locator, type Page, test } from '@playwright/test';

// Staff Management Review 3, R03 in mock mode (playwright.mock.config.ts), signed in as the Owner:
// Edit Staff and My Profile are the same four sections (Profile, Employment & Workload, Access &
// Security, Documents) under the same plain header; pay and the security actions are set apart
// from the everyday fields; Save and Cancel stay in view at 390 px. The mock's sixth member is
// Hana Kim (salary 62,000.00, four staff documents). Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const HANA = '0199c0a0-0a00-7000-8000-000000000006';
const SECTIONS = ['Profile', 'Employment & Workload', 'Access & Security', 'Documents'];

const desktop = (page: Page) => page.setViewportSize({ width: 1440, height: 1000 });
const phone = (page: Page) => page.setViewportSize({ width: 390, height: 844 });
const section = (page: Page, n: number) =>
  page.getByRole('region', { name: `${n}. ${SECTIONS[n - 1]}`, exact: true });
const saveBar = (page: Page) => page.getByTestId('edit-save-bar');

async function openHana(page: Page) {
  await page.goto(app(`/team/${HANA}`));
  await expect(page.getByLabel('First Name *')).toHaveValue('Hana', { timeout: 60_000 });
}

/** The four numbered sections, in order, each reachable from the section links. */
async function expectSections(page: Page) {
  const headings = page.getByRole('heading', { level: 2 }).filter({ hasText: /^\d\. / });
  await expect(headings).toHaveText(SECTIONS.map((name, i) => `${i + 1}. ${name}`));
  const links = page.getByTestId('profile-sections').getByRole('link');
  await expect(links).toHaveText(SECTIONS.map((name, i) => `${i + 1}. ${name}`));
  await links.nth(3).click();
  await expect(section(page, 4)).toBeInViewport();
}

/** The plain header: the title and one line, with no picture, stepper, motto or banner. */
async function expectPlainHeader(page: Page, title: string) {
  const header = page.getByTestId('profile-header');
  await expect(header.getByTestId('page-title')).toHaveText(title);
  await expect(header.locator('img, picture, video, canvas')).toHaveCount(0);
  // One icon tile and nothing else drawn: no streak, leaf or motto beside the title.
  await expect(header.locator('[aria-hidden="true"]:not(svg)')).toHaveCount(1);
  await expect(header.getByRole('list')).toHaveCount(0);
  await expect(header.locator('p')).toHaveCount(1);
}

/** The page never scrolls sideways; a failure names what sticks out. */
const noSidewaysScroll = async (page: Page) => {
  const wide = await page.evaluate(() => {
    const inner = window.innerWidth;
    if (document.documentElement.scrollWidth <= inner) return [];
    // What scrolls inside its own frame (a wide table) does not widen the page.
    const framed = (el: Element | null) => !!el?.closest('.overflow-x-auto, .overflow-hidden');
    const name = (el: Element) =>
      `${el.tagName.toLowerCase()}[${el.getAttribute('data-testid') ?? el.className.toString().slice(0, 60)}]`;
    const boxes = [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => el.getBoundingClientRect().right > inner + 1 && !framed(el.parentElement))
      .map((el) => `${name(el)} right=${Math.round(el.getBoundingClientRect().right)}`);
    // Text that runs out of its box (nowrap) widens the page without widening the box.
    const texts: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const right = range.getBoundingClientRect().right;
      if (right > inner + 1 && node.parentElement && !framed(node.parentElement))
        texts.push(
          `text "${(node.textContent ?? '').trim().slice(0, 30)}" in ${name(node.parentElement)} right=${Math.round(right)}`,
        );
    }
    return [...boxes, ...texts].slice(0, 12);
  });
  expect(wide, 'nothing is wider than the window').toEqual([]);
  const [scroll, inner] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  expect(scroll).toBeLessThanOrEqual(inner);
};

const inside = async (outer: Locator, inner: Locator) =>
  expect(outer.locator(inner)).toHaveCount(1);

test('Edit Staff: four sections under a plain header, each field in its section', async ({
  page,
}) => {
  await desktop(page);
  await openHana(page);
  await expectPlainHeader(page, 'Edit Staff Account');
  await expect(page.getByRole('link', { name: 'Back to Staff Management' })).toBeVisible();

  // Profile: who they are and how to reach them.
  for (const label of [
    'First Name *',
    'Last Name *',
    'Work Email *',
    'Phone Number',
    'Job Title *',
  ])
    await expect(section(page, 1).getByLabel(label)).toBeVisible();
  await expect(section(page, 1).getByRole('button', { name: /Department\(s\)/ })).toBeVisible();
  // Employment & Workload: employment, teams, the client workload, and pay set apart.
  for (const label of [
    'Employment Type',
    'Hire Date',
    'Work Location',
    'Work Schedule',
    'Primary Team',
    'Primary Service Specialty',
    'Maximum Active Clients (Optional)',
    'Can receive new client assignments',
  ])
    await expect(section(page, 2).getByLabel(label, { exact: true })).toBeVisible();
  await inside(section(page, 2), page.getByTestId('staff-pay'));
  // Access & Security: role and sign-in settings, and the security actions set apart.
  for (const label of ['Role *', 'User Access Level', 'Require password change at next login'])
    await expect(section(page, 3).getByLabel(label)).toBeVisible();
  await inside(section(page, 3), page.getByTestId('quick-actions'));
  // Documents: the member's staff documents.
  await expect(section(page, 4).getByTestId('document-row')).toHaveCount(4);
  await expect(section(page, 4)).toContainText('Hana_Kim_W4.pdf');
  await expectSections(page);
});

test('Edit Staff: the workload is an everyday edit, saved by Save Changes', async ({ page }) => {
  await desktop(page);
  await openHana(page);
  const max = page.getByLabel('Maximum Active Clients (Optional)');
  await max.fill('many');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByText('Use a whole number from 1 to 10,000.')).toBeVisible();
  await expect(page.getByTestId('edit-saved')).toHaveCount(0);

  await max.fill('40');
  await page.getByLabel('Can receive new client assignments').uncheck();
  await page.getByLabel('Employee ID').fill('EMP-0006');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByTestId('edit-saved')).toHaveText('Changes saved for Hana Kim.');
  await expect(max).toHaveValue('40');
  await expect(page.getByLabel('Can receive new client assignments')).not.toBeChecked();
  await expect(page.getByLabel('Employee ID')).toHaveValue('EMP-0006');
});

test('Edit Staff: a taken Employee ID is said on its field; the Access Start Date is kept', async ({
  page,
}) => {
  await desktop(page);
  await openHana(page);
  const employeeId = page.getByLabel('Employee ID');
  await employeeId.fill('EMP001');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(
    page.getByText('Another member at your firm already has this Employee ID.').first(),
  ).toBeVisible();
  await expect(employeeId).toHaveAttribute('aria-invalid', 'true');

  await employeeId.fill('EMP006');
  const access = section(page, 3);
  await access.getByLabel('Access Start Date').fill('2027-02-01');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByTestId('edit-saved')).toHaveText('Changes saved for Hana Kim.');
  await expect(access.getByLabel('Access Start Date')).toHaveValue('2027-02-01');
  await access.getByRole('button', { name: 'Clear Access Start Date' }).click();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(access.getByLabel('Access Start Date')).toHaveValue('');
  // Nothing is emailed about a change yet, and the box says so.
  const notice = access.getByLabel('Send notification of changes (not active yet)');
  await expect(notice).toBeDisabled();
  await expect(notice).not.toBeChecked();
});

test('Edit Staff: pay and security actions are apart from Save Changes', async ({ page }) => {
  await desktop(page);
  await openHana(page);
  const pay = page.getByTestId('staff-pay');
  const facts = page.getByTestId('staff-pay-facts');
  await expect(facts).toContainText('$62,000.00');
  await expect(pay).toContainText('never by Save Changes');
  // The save bar holds Save Changes and Cancel only: no pay, no security action.
  await expect(saveBar(page).getByRole('button')).toHaveText(['Save Changes']);
  await expect(saveBar(page).getByRole('link')).toHaveText(['Cancel']);
  await expect(page.getByRole('button', { name: 'Deactivate Account' })).toHaveCount(1);
  await inside(
    page.getByTestId('quick-actions'),
    page.getByRole('button', { name: 'Reset Password' }),
  );

  // An everyday edit leaves pay as it was.
  await page.getByLabel('Job Title *').fill('Senior Payroll Specialist');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByTestId('edit-saved')).toHaveText('Changes saved for Hana Kim.');
  await expect(facts).toContainText('$62,000.00');

  // Pay has its own Edit, Cancel and Save; a cancelled edit changes nothing.
  await pay.getByRole('button', { name: 'Edit Pay' }).click();
  const form = page.getByRole('form', { name: 'Pay' });
  await form.getByLabel('Pay Rate / Salary (USD)').fill('70000');
  await form.getByRole('button', { name: 'Cancel Pay Edit' }).click();
  await expect(facts).toContainText('$62,000.00');

  await pay.getByRole('button', { name: 'Edit Pay' }).click();
  await form.getByLabel('Pay Rate / Salary (USD)').fill('not a number');
  await form.getByRole('button', { name: 'Save Pay' }).click();
  await expect(form.getByText('Enter an amount like 55000.00.')).toBeVisible();
  await form.getByLabel('Pay Rate / Salary (USD)').fill('65000');
  await form.getByLabel('Pay Frequency').selectOption({ label: 'Monthly' });
  await form.getByRole('button', { name: 'Save Pay' }).click();
  await expect(page.getByTestId('pay-saved')).toHaveText('Pay saved.');
  await expect(facts).toContainText('$65,000.00');
  await expect(facts).toContainText('Monthly');
  // Saving pay is not an everyday save: the job title saved before is still there.
  await expect(page.getByLabel('Job Title *')).toHaveValue('Senior Payroll Specialist');

  // A security action asks first and runs on its own.
  await page.getByTestId('quick-actions').getByRole('button', { name: 'Reset Password' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reset Password' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('Edit Staff: a document is added, opened and archived on its own', async ({ page }) => {
  await desktop(page);
  await openHana(page);
  const docs = section(page, 4);
  await docs.getByLabel('Document type for new files').selectOption({ label: 'NDA' });
  await docs.locator('input[type=file]').setInputFiles([
    {
      name: 'Hana_Kim_NDA.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 synthetic test file'),
    },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('synthetic') },
  ]);
  await expect(page.getByTestId('documents-note')).toHaveText('1 file added.');
  await expect(docs.getByRole('alert')).toHaveText(
    'Not uploaded: notes.txt is not a PDF, JPG, PNG, DOC or DOCX file.',
  );
  const row = docs.getByTestId('document-row').filter({ hasText: 'Hana_Kim_NDA.pdf' });
  await expect(row).toContainText('NDA');
  await expect(row.getByRole('button', { name: 'View Hana_Kim_NDA.pdf' })).toBeEnabled();
  // Nothing here went through Save Changes.
  await expect(page.getByTestId('edit-saved')).toHaveCount(0);

  await row.getByRole('button', { name: 'Archive Hana_Kim_NDA.pdf' }).click();
  const ask = page.getByRole('dialog', { name: 'Archive Document' });
  await ask.getByRole('button', { name: 'Keep It' }).click();
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Archive Hana_Kim_NDA.pdf' }).click();
  await ask.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect(docs.getByTestId('document-row')).toHaveCount(4);
});

test('Edit Staff at 390 px: Save Changes and Cancel stay in view from top to bottom', async ({
  page,
}) => {
  await phone(page);
  await openHana(page);
  const save = page.getByRole('button', { name: 'Save Changes' });
  const cancel = page.getByRole('link', { name: 'Cancel', exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await noSidewaysScroll(page);
  for (const n of [2, 3, 4]) {
    await section(page, n).scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 1 });
    await expect(cancel).toBeInViewport({ ratio: 1 });
  }
  // Still usable there: a change far down the page saves without scrolling back.
  await page.getByLabel('Employee ID').fill('EMP-0390');
  await save.click();
  await expect(page.getByTestId('edit-saved')).toHaveText('Changes saved for Hana Kim.');
  await noSidewaysScroll(page);
});

test('My Profile: the same four sections and header; pay is never shown', async ({ page }) => {
  await desktop(page);
  await page.goto(app('/profile'));
  await expect(page.getByTestId('my-profile')).toContainText('Mock Owner', { timeout: 60_000 });
  await expectPlainHeader(page, 'My Profile');
  await expect(section(page, 1).getByTestId('my-phone')).toBeVisible();
  const employment = section(page, 2).getByTestId('my-employment');
  for (const text of ['Tax (fake)', 'Full-Time', 'Mar 15, 2024', '50 clients', 'Receiving new'])
    await expect(employment).toContainText(text);
  await expect(page.getByTestId('my-employment-note')).toContainText(
    'Pay details are not shown here',
  );
  await expect(page.getByText(/Pay rate|Pay type|Salary/i)).toHaveCount(0);
  // Access & Security: the role, and the person's own security actions apart from the profile.
  await expect(section(page, 3).getByTestId('my-access')).toContainText('Owner');
  await inside(section(page, 3), page.getByTestId('my-security'));
  await expect(section(page, 1).getByTestId('my-security')).toHaveCount(0);
  // Documents: an Owner reads their own staff documents; nothing to add or archive here.
  await expect(section(page, 4).getByTestId('staff-documents')).toContainText(
    'No staff documents yet.',
  );
  await expect(section(page, 4).locator('input[type=file]')).toHaveCount(0);
  await expectSections(page);
});

test('My Profile at 390 px: Save and Cancel of Edit Profile stay in view', async ({ page }) => {
  await phone(page);
  await page.goto(app('/profile'));
  await expect(page.getByTestId('my-profile')).toContainText('Mock Owner', { timeout: 60_000 });
  await noSidewaysScroll(page);
  await page.getByRole('button', { name: 'Edit Profile' }).click();
  const form = page.getByRole('form', { name: 'Edit Profile' });
  const save = form.getByRole('button', { name: 'Save' });
  const cancel = form.getByRole('button', { name: 'Cancel' });
  await form.getByLabel('First name *').fill('Morgan');
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await form.getByLabel('Job title').fill('Founder (fake)');
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
  await expect(page.getByTestId('my-profile')).toContainText('Morgan Owner');
  await noSidewaysScroll(page);
});
