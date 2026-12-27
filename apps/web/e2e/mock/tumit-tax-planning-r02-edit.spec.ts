import { readFile } from 'node:fs/promises';
import { deflateSync, crc32 } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';

// Tax Planning Review 3 (R02), in mock mode as an Owner: editing the plan's document in the app.
// Staff change the document's text, place text boxes and pictures on a page and save the layout
// with the plan for every staff member; Download Word uses the saved layout, and waits while
// there are unsaved changes. The title and the note are the plan's own. From Finalized on the
// document is read-only until Revise; a kept version keeps its layout. Unsaved changes are never
// lost without asking. Nothing is sent to the client. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/tax-planning`;
const year = new Date().getFullYear();

/** A real PNG of `width` by `height` transparent pixels (synthetic). */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.alloc((width * 4 + 1) * height))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function openDocument(page: Page) {
  await page.goto(`${base}/clients`);
  await page.getByTestId('tp-clients').getByLabel('Search clients').fill('Mitchell');
  await page.getByRole('link', { name: `${year} Tax Plan` }).click();
  await expect(page.getByTestId('plan-workflow')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('open-document-view').click();
  await expect(page.getByTestId('doc-page').first()).toBeVisible({ timeout: 60_000 });
}
const docView = (page: Page) => page.getByTestId('plan-document');
const sheets = (page: Page) => page.getByTestId('doc-page');
const editor = (page: Page) => page.getByTestId('doc-editor');
const button = (page: Page, name: string) =>
  docView(page).getByRole('button', { name, exact: true });
/** Clicks Download Word and reads the saved file. */
const wordFile = async (page: Page) => {
  const download = page.waitForEvent('download');
  await page.getByTestId('doc-download-word').click();
  const file = await download;
  return (await readFile(await file.path())).toString('utf8');
};
const save = async (page: Page) => {
  await button(page, 'Save document').click();
  await expect(page.getByText('Saved. Every staff member sees this layout')).toBeVisible();
  await expect(editor(page)).toHaveCount(0);
};
/** Away to the plan builder and back: what shows is what the plan keeps. */
const reopen = async (page: Page) => {
  await docView(page).getByRole('link', { name: 'Edit in the plan builder' }).click();
  await expect(page.getByTestId('step-review')).toBeVisible();
  await page.getByTestId('open-document-view').click();
  await expect(page.getByTestId('doc-page').first()).toBeVisible({ timeout: 60_000 });
};

test('R02: staff change the document text, and it is saved with the plan', async ({ page }) => {
  await openDocument(page);
  await expect(page.getByTestId('doc-saved')).toContainText('Not laid out yet');
  await button(page, 'Edit document').click();
  const title = editor(page).getByLabel('Title', { exact: true });
  await expect(title).toHaveValue(`${year} Tax Plan`);
  await expect(editor(page).getByText("The plan's own text.").first()).toBeVisible();
  await expect(editor(page).getByText("The plan's name. It changes in the plan")).toBeVisible();

  await title.fill('Year-end plan for the Mitchells (fake)');
  await editor(page)
    .getByLabel('Notes for the client')
    .fill('Please bring your year-end statement (fake).');
  await expect(sheets(page).getByTestId('doc-note')).toHaveText(
    'Please bring your year-end statement (fake).',
  );
  await editor(page).getByLabel('Strategies heading', { exact: true }).fill('What we suggest');
  await expect(sheets(page).getByTestId('doc-title')).toHaveText(
    'Year-end plan for the Mitchells (fake)',
  );
  await expect(sheets(page).filter({ hasText: 'What we suggest' })).not.toHaveCount(0);
  await expect(page.getByTestId('doc-unsaved')).toBeVisible();
  // The Word file uses the saved layout: it waits for the save.
  await expect(page.getByTestId('doc-download-word')).toBeDisabled();

  // A heading cannot be left empty; the plan's own text comes back with one click.
  await editor(page).getByLabel('Strategies heading', { exact: true }).fill('');
  await button(page, 'Save document').click();
  await expect(page.getByText('Strategies heading: Write the heading.')).toBeVisible();
  await editor(page)
    .getByRole('button', { name: "Use the plan's text for Strategies heading" })
    .click();
  await expect(editor(page).getByLabel('Strategies heading', { exact: true })).toHaveValue(
    'Recommended strategies',
  );
  await save(page);
  await expect(page.getByTestId('doc-saved')).toContainText('Layout saved by Mock User');

  await reopen(page);
  await expect(sheets(page).getByTestId('doc-title')).toHaveText(
    'Year-end plan for the Mitchells (fake)',
  );
  const word = await wordFile(page);
  expect(word).toContain('Year-end plan for the Mitchells (fake)');
  expect(word).toContain('Recommended strategies');

  // One source: the plan has the new name and the note, and the Client Plan shows them.
  await docView(page).getByRole('link', { name: 'Edit in the plan builder' }).click();
  await expect(page.getByTestId('plan-editor')).toContainText(
    'Year-end plan for the Mitchells (fake)',
  );
  await page.getByTestId('step-review').getByRole('tab', { name: 'Client Plan' }).click();
  await expect(page.getByLabel('Note for the client')).toHaveValue(
    'Please bring your year-end statement (fake).',
  );
  await expect(page.getByTestId('client-plan-note-text')).toHaveText(
    'Please bring your year-end statement (fake).',
  );
});

test('R02: a text box is placed, moved and saved on the page', async ({ page }) => {
  await openDocument(page);
  await button(page, 'Edit document').click();
  await button(page, 'Add text box').click();
  const box = sheets(page).first().getByTestId('doc-box');
  await expect(box).toHaveCount(1);
  await box.getByLabel('Text box text').fill('Call us before December 31 (fake)');
  const place = page.getByRole('group', { name: 'Selected text box' });
  await expect(place.getByLabel('From left (in)')).toHaveValue('1');
  await expect(place.getByLabel('From top (in)')).toHaveValue('3');

  // Dragged by its handle: it moves on the page by as much.
  const handle = box.getByLabel('Move the text box');
  await handle.scrollIntoViewIfNeeded();
  const start = (await handle.boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 96, start.y + start.height / 2 + 48, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(place.getByLabel('From left (in)')).toHaveValue('2');
  await expect(place.getByLabel('From top (in)')).toHaveValue('3.5');
  // Or set exactly.
  await place.getByLabel('Width (in)').fill('4');
  await expect(box).toHaveCSS('width', '384px');

  await save(page);
  await reopen(page);
  const saved = sheets(page).first().getByTestId('doc-box');
  await expect(saved).toHaveText('Call us before December 31 (fake)');
  await expect(saved).toHaveCSS('left', '192px');
  const word = await wordFile(page);
  expect(word).toContain('Text box (page 1): Call us before December 31 (fake)');

  // Removed again, and saved.
  await button(page, 'Edit document').click();
  await sheets(page).first().getByTestId('doc-box-text').click();
  await page.getByTestId('doc-remove').click();
  await expect(sheets(page).getByTestId('doc-box')).toHaveCount(0);
  await save(page);
  expect(await wordFile(page)).not.toContain('Text box (page 1)');
});

test('R02: a picture is added, resized and saved; Cancel leaves the saved layout', async ({
  page,
}) => {
  await openDocument(page);
  await button(page, 'Edit document').click();
  await page.getByTestId('doc-picture-file').setInputFiles({
    name: 'fake-chart.png',
    mimeType: 'image/png',
    buffer: png(480, 240),
  });
  const picture = sheets(page).first().getByTestId('doc-picture');
  await expect(picture).toHaveCount(1);
  await expect(picture.getByRole('img', { name: 'Picture in the document' })).toBeVisible();
  const place = page.getByRole('group', { name: 'Selected picture' });
  await expect(place.getByLabel('Width (in)')).toHaveValue('2.5');

  // Without a mouse: it is selected from the keyboard, and its place is set exactly.
  await place.getByRole('button', { name: 'Done' }).click();
  await expect(place).toHaveCount(0);
  const select = picture.getByRole('button', { name: 'Select the picture' });
  await expect(select).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('doc-save').focus();
  for (let i = 0; i < 20 && !(await select.evaluate((e) => e === document.activeElement)); i += 1)
    await page.keyboard.press('Tab');
  await expect(select).toBeFocused();
  await expect(place).toBeVisible();
  await expect(select).toHaveAttribute('aria-pressed', 'true');

  // Resized by its corner: it keeps its shape.
  const corner = picture.getByLabel('Resize the picture');
  await corner.scrollIntoViewIfNeeded();
  const c = (await corner.boundingBox())!;
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.mouse.down();
  await page.mouse.move(c.x + c.width / 2 + 96, c.y + c.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(place.getByLabel('Width (in)')).toHaveValue('3.5');
  await expect(picture).toHaveCSS('width', '336px');
  await expect(picture).toHaveCSS('height', '168px');

  // A file that is not a PNG or JPEG is refused before anything is sent.
  await page.getByTestId('doc-picture-file').setInputFiles({
    name: 'fake.gif',
    mimeType: 'image/gif',
    buffer: Buffer.from('GIF89a'),
  });
  await expect(
    page.getByText('The picture could not be added. Choose a PNG or JPEG picture.'),
  ).toBeVisible();

  await save(page);
  expect(await wordFile(page)).toContain('Pictures: 1');

  // Cancel: the changes go, the saved layout stays.
  await button(page, 'Edit document').click();
  await button(page, 'Add text box').click();
  await expect(sheets(page).getByTestId('doc-box')).toHaveCount(1);
  await button(page, 'Cancel').click();
  await expect(sheets(page).getByTestId('doc-box')).toHaveCount(0);
  await expect(sheets(page).getByTestId('doc-picture')).toHaveCount(1);
  await expect(page.getByTestId('doc-download-word')).toBeEnabled();
});

const finalize = async (page: Page) => {
  await page
    .getByTestId('workflow-actions')
    .getByRole('button', { name: 'Finalize Plan', exact: true })
    .click();
  await expect(page.getByText('Plan finalized.')).toBeVisible();
};

test('R02: a finalized document is read-only until Revise, and keeps its layout', async ({
  page,
}) => {
  await openDocument(page);
  await button(page, 'Edit document').click();
  await editor(page).getByLabel('Title', { exact: true }).fill('Kept title (fake)');
  await editor(page).getByLabel('Strategies heading', { exact: true }).fill('Kept heading (fake)');
  await save(page);

  await docView(page).getByRole('link', { name: 'Edit in the plan builder' }).click();
  await finalize(page);
  const row = page.getByTestId('version-row').first();
  const version = /Version (\d+)/.exec((await row.textContent()) ?? '')![1]!;
  await row.getByRole('link', { name: `Document View of version ${version}` }).click();
  await expect(page.getByTestId('doc-page-label').first()).toHaveText(`VERSION ${version}`);
  await expect(sheets(page).getByTestId('doc-title')).toHaveText('Kept title (fake)');
  await expect(page.getByTestId('doc-saved')).toContainText(
    `This is the layout kept with version ${version}`,
  );
  await expect(button(page, 'Edit document')).toHaveCount(0);

  // The plan as it is now is the finalized version: read-only, and it says why.
  await docView(page).getByLabel('Version', { exact: true }).selectOption('');
  await expect(page.getByTestId('doc-locked')).toHaveText(
    'This document is read-only. Use Revise to change a finalized plan.',
  );
  await expect(button(page, 'Edit document')).toHaveCount(0);
  await expect(sheets(page).filter({ hasText: 'Kept heading (fake)' })).not.toHaveCount(0);

  // Revised, the working copy changes; the kept version does not.
  await docView(page).getByRole('link', { name: 'Edit in the plan builder' }).click();
  await page
    .getByTestId('workflow-actions')
    .getByRole('button', { name: 'Revise Plan', exact: true })
    .click();
  await page.getByRole('dialog').getByLabel('Reason *').fill('A new heading (fake)');
  await page.getByRole('dialog').getByRole('button', { name: 'Revise Plan' }).click();
  await expect(page.getByTestId('plan-editor')).toContainText('In Progress');
  await page.getByTestId('open-document-view').click();
  await expect(page.getByTestId('doc-locked')).toHaveCount(0);
  await button(page, 'Edit document').click();
  await editor(page).getByLabel('Title', { exact: true }).fill('New title (fake)');
  // Another version waits: switching now would drop what is being written.
  await expect(docView(page).getByLabel('Version', { exact: true })).toBeDisabled();
  await expect(
    docView(page).getByText('Save or cancel your changes to see another version.'),
  ).toBeVisible();
  await save(page);
  await docView(page).getByLabel('Version', { exact: true }).selectOption(version);
  await expect(sheets(page).getByTestId('doc-title')).toHaveText('Kept title (fake)');
  expect(await wordFile(page)).toContain('Kept title (fake)');
});

test('R02: leaving the document with unsaved changes asks first', async ({ page }) => {
  await openDocument(page);
  await button(page, 'Edit document').click();
  await button(page, 'Add text box').click();
  await docView(page).getByRole('link', { name: 'Edit in the plan builder' }).click();
  await expect(page.getByTestId('leave-guard')).toBeVisible();
  await page.getByRole('button', { name: 'Stay on this page' }).click();
  await expect(sheets(page).getByTestId('doc-box')).toHaveCount(1);
  await docView(page).getByRole('link', { name: 'Edit in the plan builder' }).click();
  await page.getByRole('button', { name: 'Leave without saving' }).click();
  await expect(page.getByTestId('step-review')).toBeVisible();
  await page.getByTestId('open-document-view').click();
  await expect(page.getByTestId('doc-page').first()).toBeVisible();
  await expect(sheets(page).getByTestId('doc-box')).toHaveCount(0);
});

const otherSave = (page: Page) =>
  page.evaluate(() => sessionStorage.setItem('firmivra-mock:tax-plan-other-save', 'on'));

test('R02: a save someone else made in between is never lost, nor is the draft', async ({
  page,
}) => {
  await openDocument(page);
  await button(page, 'Edit document').click();
  await editor(page).getByLabel('Title', { exact: true }).fill('My title (fake)');
  await otherSave(page);
  await page.getByTestId('doc-save').click();
  const conflict = page.getByTestId('doc-conflict');
  await expect(conflict).toContainText('someone else changed this plan while you were editing');
  // What was written is still here, and nothing was saved over the other person's change.
  await expect(editor(page).getByLabel('Title', { exact: true })).toHaveValue('My title (fake)');

  // Their version: the draft goes, and the document reads as they saved it.
  await conflict.getByRole('button', { name: 'Load their version' }).click();
  await expect(editor(page)).toHaveCount(0);
  await expect(page.getByTestId('doc-saved')).toContainText('Layout saved by Alex Rivera');
  await expect(sheets(page).getByTestId('doc-note')).toHaveText('A note from Alex (sample).');
  await expect(sheets(page).getByTestId('doc-title')).toHaveText(`${year} Tax Plan`);

  // Or knowingly over it: only what was changed here changes in the plan (Alex's note stays).
  await button(page, 'Edit document').click();
  await editor(page).getByLabel('Title', { exact: true }).fill('My title (fake)');
  await otherSave(page);
  await page.getByTestId('doc-save').click();
  await conflict.getByRole('button', { name: 'Save mine over it' }).click();
  await expect(page.getByText('Saved. Every staff member sees this layout')).toBeVisible();
  await expect(page.getByTestId('doc-saved')).toContainText('Layout saved by Mock User');
  await expect(sheets(page).getByTestId('doc-title')).toHaveText('My title (fake)');
  await expect(sheets(page).getByTestId('doc-note')).toHaveText('A note from Alex (sample).');
});

test('R02: the document editor fits a 390 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDocument(page);
  await button(page, 'Edit document').click();
  await button(page, 'Add text box').click();
  for (const [name, item] of [
    ['Title', editor(page).getByLabel('Title', { exact: true })],
    ['Add text box', button(page, 'Add text box')],
    ['Add picture', button(page, 'Add picture')],
    ['Selected text box', page.getByRole('group', { name: 'Selected text box' })],
    ['Save document', button(page, 'Save document')],
    ['the text box', sheets(page).first().getByTestId('doc-box')],
  ] as const) {
    await item.scrollIntoViewIfNeeded();
    const b = (await item.boundingBox())!;
    expect(b.x, name).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width, name).toBeLessThanOrEqual(390);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
