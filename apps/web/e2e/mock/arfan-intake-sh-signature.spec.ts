import { expect, type Page, test } from '@playwright/test';

// Intake guide A SH-04.1: the last step ends in Payroll's "Confirm & Sign" panel, where the client
// types or draws the signature, and the firm sees it on the form. Mock mode, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = `http://portal.localhost:${port}`;

test.describe.configure({ timeout: 240_000 });

/** Fills what is still empty and required on the step. */
async function fillRest(page: Page) {
  const root = page.getByTestId('intake-page').locator('form');
  for (let round = 0; round < 3; round += 1) {
    for (const input of await root.locator('input:visible').all()) {
      const type = (await input.getAttribute('type')) ?? 'text';
      if (['radio', 'checkbox', 'file'].includes(type) || (await input.inputValue())) continue;
      const kind = (await input.getAttribute('data-type')) ?? '';
      const value =
        type === 'email'
          ? 'owner@example.test'
          : type === 'tel'
            ? '4045550123'
            : type === 'password'
              ? '123456789'
              : type === 'url'
                ? 'example.test'
                : kind === 'zip'
                  ? '30303'
                  : kind === 'year'
                    ? '2026'
                    : kind === 'currency' || (await input.getAttribute('inputmode')) === 'decimal'
                      ? '100'
                      : 'Synthetic answer';
      await input.fill(value);
    }
    for (const area of await root.locator('textarea:visible').all()) {
      if (!(await area.inputValue())) await area.fill('Synthetic details.');
    }
    for (const select of await root.locator('select:visible').all()) {
      // A list of states adds one each time it is chosen: the test picks those itself.
      if ((await select.locator('option').first().textContent())?.includes('state(s)')) continue;
      if ((await select.locator('option').first().textContent())?.includes('Add another')) continue;
      if (!(await select.inputValue())) await select.selectOption({ index: 1 });
    }
    for (const set of await root.locator('fieldset:visible').all()) {
      const choices = set.locator('input[type=radio], input[type=checkbox]');
      if ((await choices.count()) === 0 || (await set.locator('input:checked').count()) > 0)
        continue;
      await choices.first().check();
    }
  }
}

async function draw(page: Page) {
  const canvas = page.getByTestId('signature-canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.3, { steps: 8 });
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.6, { steps: 8 });
  await page.mouse.up();
}

test('a client draws the signature in Confirm & Sign, clears it, and submits', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${portal}/lvp/begin/quarterly-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();
  const line = page.getByTestId('step-line');
  await expect(line).toHaveText(/^Step 1 of 4/, { timeout: 60_000 });
  await page.getByLabel('No payments yet').check();
  for (const next of [2, 3, 4]) {
    await fillRest(page);
    await page.getByTestId('intake-next').click();
    await expect(line).toHaveText(new RegExp(`^Step ${String(next)} of 4`), { timeout: 30_000 });
  }

  // The agreement to read, then the boxes, the name, the date and the signature.
  await expect(page.getByText('3. Review Our Service Agreement')).toBeVisible();
  await expect(page.getByText('4. Confirm & Sign')).toBeVisible();
  const sign = page.getByTestId('confirm-sign');
  for (const box of await sign.getByRole('checkbox').all()) await box.check();
  await sign.getByLabel('Full Name *').fill('Avery Example');

  await sign.getByRole('tab', { name: 'Draw' }).click();
  await page.getByTestId('intake-next').click();
  await expect(page.getByText('Please draw your signature to continue.').first()).toBeVisible();
  await draw(page);
  await expect(page.getByText('Please draw your signature to continue.')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/sh-confirm-sign.png', fullPage: true });
  await sign.getByRole('button', { name: 'Clear' }).click();
  await page.getByTestId('intake-next').click();
  await expect(page.getByText('Please draw your signature to continue.').first()).toBeVisible();
  await draw(page);

  // Kept when the client looks at another step first.
  await page.getByTestId('intake-back').click();
  await expect(line).toHaveText(/^Step 3 of 4/, { timeout: 30_000 });
  await page.getByTestId('intake-next').click();
  await expect(line).toHaveText(/^Step 4 of 4/, { timeout: 30_000 });
  await expect(sign.getByRole('button', { name: 'Clear' })).toBeEnabled();
  await expect
    .poll(() =>
      page.getByTestId('signature-canvas').evaluate((el) => {
        const c = el as HTMLCanvasElement;
        const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
        return data.some((v) => v > 0);
      }),
    )
    .toBe(true);

  await page.setViewportSize({ width: 390, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: 'test-results/sh-confirm-sign-390.png', fullPage: true });

  await page.getByTestId('intake-consent').getByRole('checkbox').check();
  const next = page.getByTestId('intake-next');
  await next.click();
  await expect(page).toHaveURL(/\/begin\/done\?form=quarterly-tax$/, { timeout: 60_000 });
});

test('the firm sees how a submitted form was signed', async ({ page }) => {
  await page.goto(`http://app.localhost:${port}/intake-forms/0199c0d0-0a00-7000-8000-000000000003`);
  const card = page.getByTestId('card-signature');
  await expect(card).toContainText('Bruno Sandoval', { timeout: 60_000 });
  await expect(card).toContainText('Client Intake Agreement (sample) (version 2)');

  // A drawn one shows its picture.
  await page.goto(`http://app.localhost:${port}/intake-forms/0199c0d0-0a00-7000-8000-000000000010`);
  const drawing = card.getByRole('img', { name: 'Signature drawn by Grace Pruitt' });
  await expect(drawing).toBeVisible({ timeout: 60_000 });
  expect(await drawing.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(300);
  await expect(card).toContainText('Drawn by Grace Pruitt');
  await card.screenshot({ path: 'test-results/sh-firm-drawing.png' });
});

// The review's documents on a phone: the name has its own line, clear of the upload date.
test('on a phone an uploaded document keeps its name clear of the date', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${portal}/lvp/intake/0199b6a8-0000-7000-8000-000000000002`);
  const steps = page.getByRole('list', { name: 'Intake progress' });
  await steps
    .getByRole('button', { name: /^Go to / })
    .last()
    .click();
  const row = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: /^Replace / }) })
    .first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  const name = (await row.locator('.font-display').boundingBox())!;
  const date = (await row.getByText(/^Uploaded /).boundingBox())!;
  expect(date.y).toBeGreaterThanOrEqual(name.y + name.height);
});
