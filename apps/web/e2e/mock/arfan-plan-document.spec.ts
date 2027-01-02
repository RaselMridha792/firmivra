import { expect, type Page, test } from '@playwright/test';

// Business Advisory Review 3 BP-05 (the plan's paged document), in mock mode: writing on the
// pages, tables, charts, pictures and text boxes that move and resize, sections in the staff's
// order, page breaks, and everything there again after leaving and reopening. The API's own checks
// are in apps/api/test/e2e/advisory-plan-document.e2e.test.ts.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/business-advisory/plans`;

/** Opens the document of a plan that can still change: the first one the mock says so of. */
async function open(page: Page) {
  await page.goto(`${base}/${PLAN}/document`);
  await expect(page.getByTestId('plan-document')).toBeVisible({ timeout: 60_000 });
}
const PLAN = '0199c0f1-a400-7000-8000-000000000002';
const tool = (page: Page, name: string) =>
  page.getByTestId('doc-toolbar').getByRole('button', { name, exact: true });
const addSection = async (page: Page, title: string) => {
  await page.getByRole('button', { name: 'Add section' }).click();
  const field = page.getByRole('textbox', { name: /^Title of section/ }).last();
  await field.fill(title);
};
const save = async (page: Page) => {
  await page.getByRole('button', { name: 'Save now', exact: true }).click();
  await expect(page.getByTestId('save-state')).toHaveText(/^Saved /);
};

test('BP-05: formatted text, a table and a text box stay as they were laid out', async ({
  page,
}) => {
  await open(page);
  await addSection(page, 'Market analysis');
  const text = page.getByRole('textbox', { name: 'Text of Market analysis' });
  await text.click();
  await tool(page, 'Heading 1').click();
  await page.keyboard.type('Who we serve');
  await page.keyboard.press('Enter');
  // After a heading the text goes on as plain text.
  await expect(tool(page, 'Normal text')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.type('Local ');
  await page.keyboard.press('Control+b');
  await page.keyboard.type('families');
  await page.keyboard.press('Control+b');
  await page.keyboard.press('Enter');
  await tool(page, 'Bulleted list').click();
  await page.keyboard.type('Weekday lunches');
  await expect(text.locator('p')).toHaveCount(3);
  await expect(text.locator('p b')).toHaveText('families');
  await expect(text.locator('p').nth(2)).toHaveAttribute('data-s', 'bullet');

  await tool(page, 'Insert table').click();
  const table = page.getByTestId('doc-table');
  await expect(table.getByRole('row')).toHaveCount(3);
  await table.getByRole('textbox', { name: 'Row 1, column 1' }).click();
  await page.keyboard.type('Rival');
  const panel = page.getByTestId('object-panel');
  await panel.getByRole('button', { name: 'Add row' }).click();
  await panel.getByRole('button', { name: 'Add column' }).click();
  await expect(table.getByRole('row')).toHaveCount(4);
  await expect(table.getByRole('columnheader')).toHaveCount(4);
  await panel.getByLabel('Width (in)').fill('4');
  await expect
    .poll(async () => (await table.boundingBox())!.width / 96)
    .toBeCloseTo(await scaled(page, 4), 1);

  await tool(page, 'Insert text box').click();
  const box = page.getByTestId('doc-box');
  await box.getByRole('textbox', { name: 'Text box' }).click();
  await page.keyboard.type('Remember this');
  await panel.getByLabel('Left (in)').fill('2');
  const left = async () =>
    (await box.boundingBox())!.x - (await page.getByTestId('doc-sheet').first().boundingBox())!.x;
  await expect.poll(async () => (await left()) / 96).toBeCloseTo(await scaled(page, 3), 1);

  await save(page);
  // Leaving and coming back.
  await page.getByRole('link', { name: 'Back to business plans' }).click();
  await expect(page).toHaveURL(/business-advisory\/plans$/);
  await page.goBack();
  await expect(
    page.getByRole('textbox', { name: 'Text of Market analysis' }).first(),
  ).toContainText('Local families');
  await expect(page.getByTestId('doc-table').getByRole('row')).toHaveCount(4);
  await expect(page.getByTestId('doc-box')).toContainText('Remember this');
  await expect.poll(async () => (await left()) / 96).toBeCloseTo(await scaled(page, 3), 1);
});

/** Inches on the page as inches on the screen, for the page's own scale. */
const scaled = async (page: Page, inches: number) =>
  (inches * (await page.getByTestId('doc-sheet').first().boundingBox())!.width) / 816;

test('BP-05: objects move and resize by mouse, and undo takes it back', async ({ page }) => {
  await open(page);
  await addSection(page, 'Goals');
  await page.getByRole('textbox', { name: 'Text of Goals' }).click();
  await page.keyboard.type('First line');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second line');
  await tool(page, 'Insert text box').click();
  const box = page.getByTestId('doc-box');
  const was = (await box.boundingBox())!;

  // The corner resizes.
  await page.mouse.move(was.x + was.width, was.y + was.height);
  await page.mouse.down();
  await page.mouse.move(was.x + was.width + 80, was.y + was.height + 60, { steps: 4 });
  await page.mouse.up();
  const large = (await box.boundingBox())!;
  expect(large.width - was.width).toBeGreaterThan(60);
  expect(large.height - was.height).toBeGreaterThan(40);

  // The handle moves it across, and up between the two lines.
  const second = (await page.getByText('Second line').boundingBox())!;
  await page.mouse.move(large.x, large.y);
  await page.mouse.down();
  await page.mouse.move(large.x + 60, second.y + 2, { steps: 6 });
  await expect(page.getByTestId('doc-drop-line')).toBeVisible();
  await page.mouse.up();
  await expect
    .poll(async () => (await page.getByText('Second line').boundingBox())!.y)
    .toBeGreaterThan((await page.getByText('First line').boundingBox())!.y + 100);
  expect((await box.boundingBox())!.x - large.x).toBeGreaterThan(40);

  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await box.boundingBox())!.y)
    .toBeGreaterThan((await page.getByText('Second line').boundingBox())!.y);
  // The same from the panel, without a mouse.
  await box.getByRole('textbox').click();
  await page.getByRole('button', { name: 'Move the text box up' }).press('Enter');
  await expect
    .poll(async () => (await page.getByText('Second line').boundingBox())!.y)
    .toBeGreaterThan((await box.boundingBox())!.y);
});

test('BP-05: a chart is drawn from the figures typed in, and a picture is placed', async ({
  page,
}) => {
  await open(page);
  await addSection(page, 'Figures');
  await page.getByRole('textbox', { name: 'Text of Figures' }).click();
  await tool(page, 'Insert chart').click();
  const dialog = page.getByRole('dialog', { name: 'Add a chart' });
  await dialog.getByLabel('Chart title').fill('Sales by quarter');
  await dialog.getByLabel('Label 1', { exact: true }).fill('Q1');
  await dialog.getByLabel('Series 1, value 1').fill('$1,200');
  await dialog.getByLabel('Series 1, value 2').fill('abc');
  await dialog.getByRole('button', { name: 'Add chart' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Enter a number for every value.');
  await dialog.getByLabel('Series 1, value 2').fill('2400');
  await dialog.getByRole('button', { name: 'Remove label 3' }).click();
  await dialog.getByRole('button', { name: 'Add chart' }).click();
  await expect(dialog).toBeHidden();
  const chart = page.getByTestId('doc-chart');
  await expect(chart.getByRole('img')).toHaveAccessibleName(
    'Sales by quarter: Q1 1200, Value 2 2400',
  );
  await expect(chart.locator('rect')).toHaveCount(2);

  await page.getByTestId('picture-file').setInputFiles({
    name: 'shop.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  const picture = page.getByTestId('doc-picture');
  await expect(picture).toBeVisible();
  await page.getByTestId('object-panel').getByLabel('Description').fill('The shop front');
  await expect(picture.getByRole('img', { name: 'The shop front' })).toBeVisible();
  await save(page);

  await picture.getByRole('button', { name: 'Select the picture' }).focus();
  await page.keyboard.press('Delete');
  await expect(picture).toBeHidden();
});

test('BP-05: sections reorder, and pages break where they should', async ({ page }) => {
  await open(page);
  await addSection(page, 'Alpha');
  await addSection(page, 'Beta');
  const sections = page.getByTestId('sections-panel').getByRole('listitem');
  await expect(sections).toHaveText([/^Alpha/, /^Beta/]);
  await page.getByRole('button', { name: 'Move Beta up' }).click();
  await expect(sections).toHaveText([/^Beta/, /^Alpha/]);
  await expect(page.getByTestId('page-count')).toHaveText('1 page, US Letter');

  await page.getByRole('checkbox', { name: 'Alpha starts a new page' }).check();
  await expect(page.getByTestId('page-count')).toHaveText('2 pages, US Letter');
  await expect(sections.nth(1)).toContainText('Page 2');
  await expect(page.getByTestId('doc-sheet')).toHaveCount(2);

  await page.getByRole('textbox', { name: 'Text of Alpha' }).click();
  await page.keyboard.type('Before the break');
  await page.keyboard.press('Enter');
  await page.keyboard.type('After the break');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  await tool(page, 'Insert page break').click();
  await expect(page.getByTestId('page-count')).toHaveText('3 pages, US Letter');
  const third = (await page.getByTestId('doc-sheet').nth(2).boundingBox())!;
  await expect
    .poll(async () => (await page.getByText('After the break').boundingBox())!.y)
    .toBeGreaterThan(third.y);
  await page.getByRole('button', { name: 'Remove the page break' }).click();
  await expect(page.getByTestId('page-count')).toHaveText('2 pages, US Letter');
});
