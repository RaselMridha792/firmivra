import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

// Tax Planning Review 3 (R01), in mock mode as an Owner: Preview PDF and Download PDF in Review &
// Save and in Version History. A plan in progress is a Draft; a kept version is drawn as it was
// kept and stays the same after a revision. Making a PDF never sends anything. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/tax-planning`;
const year = new Date().getUTCFullYear();

const openReview = async (page: Page, client: string, plan: string) => {
  await page.goto(`${base}/clients`);
  await page.getByTestId('tp-clients').getByLabel('Search clients').fill(client);
  await page.getByRole('link', { name: plan }).click();
  await expect(page.getByTestId('plan-workflow')).toBeVisible({ timeout: 60_000 });
  await page
    .getByTestId('stepper')
    .getByRole('link', { name: /Review & Save/ })
    .click();
  await expect(page.getByTestId('step-review')).toBeVisible();
};
const action = (page: Page, name: string) =>
  page.getByTestId('workflow-actions').getByRole('button', { name, exact: true });
/** Clicks a Download PDF control and reads the saved file. */
const saved = async (page: Page, click: () => Promise<void>) => {
  const download = page.waitForEvent('download');
  await click();
  const file = await download;
  return {
    name: file.suggestedFilename(),
    text: (await readFile(await file.path())).toString('latin1'),
  };
};
/** The preview dialog with its first page drawn. */
const preview = async (page: Page, file: RegExp) => {
  const dialog = page.getByRole('dialog').filter({ hasText: 'Preview PDF' });
  await expect(dialog).toContainText('nothing is sent to the client');
  const box = dialog.getByTestId('plan-pdf-preview');
  await expect(box).toHaveAttribute('data-file', file);
  await expect(box.getByTestId('pdf-page').first()).toHaveAttribute('data-drawn', 'true', {
    timeout: 30_000,
  });
  await expect(box.getByTestId('pdf-error')).toHaveCount(0);
  return dialog;
};

test('R01: a plan in progress previews and downloads as a Draft from Review & Save', async ({
  page,
}) => {
  await openReview(page, 'Mitchell', `${year} Tax Plan`);
  const pdf = page.getByTestId('plan-pdf');
  await expect(pdf.getByRole('heading', { name: 'Plan PDF' })).toBeVisible();
  await expect(pdf.getByTestId('plan-pdf-note')).toContainText(
    'marked Draft until it is finalized',
  );
  await expect(pdf.getByTestId('plan-pdf-note')).toContainText('Nothing is sent to the client');
  const status = (await page.getByTestId('review-status').textContent()) ?? '';

  await pdf.getByRole('button', { name: 'Preview PDF' }).click();
  const dialog = await preview(page, /-draft\.pdf$/);
  await page.screenshot({ path: test.info().outputPath('draft-preview.png') });
  // The preview's own Download PDF saves the same draft.
  const fromPreview = await saved(page, () =>
    dialog.getByRole('button', { name: 'Download PDF' }).click(),
  );
  expect(fromPreview.name).toMatch(/-draft\.pdf$/);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const file = await saved(page, () => pdf.getByRole('button', { name: 'Download PDF' }).click());
  expect(file.name).toBe(`${year}-Tax-Plan-${year}-draft.pdf`);
  expect(file.text.startsWith('%PDF-')).toBe(true);
  expect(file.text).toContain('(DRAFT)');
  expect(file.text).toContain(`Tax year ${year} - Draft`);
  await expect(
    page.getByText(`Downloaded ${file.name}. Nothing was sent to the client.`),
  ).toBeVisible();
  // Making the PDF changed nothing: the same status, and no version was kept.
  await expect(page.getByTestId('review-status')).toHaveText(status);
  await expect(page.getByTestId('version-row')).toHaveCount(0);
});

test('R01: each kept version has its PDF in Version History, unchanged by a revision', async ({
  page,
}) => {
  await openReview(page, 'Mitchell', `${year} Tax Plan`);
  await action(page, 'Finalize Plan').click();
  await expect(page.getByText('Plan finalized.')).toBeVisible();

  // Finalized: the plan's own PDF is the kept version, not a draft.
  const pdf = page.getByTestId('plan-pdf');
  await expect(pdf.getByTestId('plan-pdf-note')).toContainText('as it was kept');
  const current = await saved(page, () =>
    pdf.getByRole('button', { name: 'Download PDF' }).click(),
  );
  expect(current.name).toMatch(new RegExp(`^${year}-Tax-Plan-${year}-v\\d+\\.pdf$`));
  expect(current.text).not.toContain('DRAFT');
  const version = /-v(\d+)\.pdf$/.exec(current.name)![1]!;

  const history = page.getByTestId('plan-versions');
  await expect(history.getByRole('heading', { name: 'Version History' })).toBeVisible();
  const row = history.getByTestId('version-row').filter({ hasText: `Version ${version}` });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: `Preview PDF of version ${version}` }).click();
  const dialog = await preview(page, new RegExp(`-v${version}\\.pdf$`));
  await page.screenshot({ path: test.info().outputPath('version-preview.png') });
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  const kept = await saved(page, () =>
    row.getByRole('button', { name: `Download PDF of version ${version}` }).click(),
  );
  expect(kept.name).toBe(current.name);
  expect(kept.text).toBe(current.text);
  expect(kept.text).toContain(`Tax year ${year} - Version ${version}`);

  // The version's own view offers the same two.
  await row.getByTestId('view-version').click();
  const view = page.getByRole('dialog').filter({ hasText: `Version ${version}` });
  await expect(view.getByTestId('version-view')).toBeVisible();
  const fromView = await saved(page, () =>
    view.getByRole('button', { name: 'Download PDF' }).click(),
  );
  expect(fromView.text).toBe(current.text);
  await view.getByRole('button', { name: 'Preview PDF' }).click();
  const fromViewPreview = await preview(page, new RegExp(`-v${version}\\.pdf$`));
  await fromViewPreview.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Revised: the plan is a draft again, and the kept version's PDF is the file it was.
  await action(page, 'Revise Plan').click();
  await page
    .getByRole('dialog')
    .getByLabel('Reason *')
    .fill('The client asked for a change (fake)');
  await page.getByRole('dialog').getByRole('button', { name: 'Revise Plan' }).click();
  await expect(page.getByTestId('plan-editor')).toContainText('In Progress');
  await expect(pdf.getByTestId('plan-pdf-note')).toContainText(
    'marked Draft until it is finalized',
  );
  const draft = await saved(page, () => pdf.getByRole('button', { name: 'Download PDF' }).click());
  expect(draft.name).toMatch(/-draft\.pdf$/);
  expect(draft.text).toContain('(DRAFT)');
  const after = await saved(page, () =>
    row.getByRole('button', { name: `Download PDF of version ${version}` }).click(),
  );
  expect(after.name).toBe(current.name);
  expect(after.text).toBe(current.text);
});

test('R01: the PDF controls fit a 390 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openReview(page, 'Mitchell', `${year} Tax Plan`);
  await action(page, 'Finalize Plan').click();
  await expect(page.getByText('Plan finalized.')).toBeVisible();
  // The step is drawn again once the plan has been read again: measure it after that.
  await expect(page.getByTestId('plan-frozen')).toBeVisible();
  const pdf = page.getByTestId('plan-pdf');
  const row = page.getByTestId('version-row').first();
  for (const control of [
    pdf.getByRole('button', { name: 'Preview PDF' }),
    pdf.getByRole('button', { name: 'Download PDF' }),
    row.getByRole('button', { name: /^Preview PDF of version/ }),
    row.getByRole('button', { name: /^Download PDF of version/ }),
  ]) {
    await control.scrollIntoViewIfNeeded();
    const box = (await control.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await pdf.getByRole('button', { name: 'Preview PDF' }).click();
  const dialog = await preview(page, /-v\d+\.pdf$/);
  const shown = (await dialog.boundingBox())!;
  expect(shown.x).toBeGreaterThanOrEqual(0);
  expect(shown.x + shown.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: test.info().outputPath('mobile-preview.png') });
});
