// Shared steps of the Intake guide B mock specs. Synthetic data only.
import { expect, type Locator, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const origin = `http://portal.localhost:${port}`;

export async function startForm(page: Page, form: string) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/${form}`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();
  await expect(page.getByTestId('step-line')).toHaveText(/^Step 1 of/, { timeout: 60_000 });
}

const VALUES: Record<string, string> = {
  date: '2015-06-01',
  month: '2025-06',
  email: 'owner@example.test',
  tel: '4045550123',
  password: '123456789',
  url: 'example.test',
  zip: '30303',
  year: '2025',
  currency: '100',
  number: '3',
};

/** Answers every empty shown field of the step with made-up values, leaving the choices made. */
export async function fillRest(
  page: Page,
  root: Locator = page.getByTestId('intake-page').locator('form'),
) {
  for (let round = 0; round < 3; round += 1) {
    for (const set of await root.locator('fieldset:visible').all()) {
      const choices = set.locator('input[type=radio], input[type=checkbox]');
      if ((await choices.count()) === 0 || (await set.locator('input:checked').count()) > 0)
        continue;
      await choices.first().check();
    }
    // A required document with no file: say it is not available.
    for (const slot of await root.locator('[data-slot]').all()) {
      const missing = slot.getByLabel("I don't have this document");
      if ((await missing.count()) === 0 || (await slot.getByText('*').count()) === 0) continue;
      if ((await slot.getByRole('listitem').count()) === 0) await missing.check();
    }
    for (const input of await root.locator('input:visible').all()) {
      const type = (await input.getAttribute('type')) ?? 'text';
      if (['radio', 'checkbox', 'file'].includes(type) || (await input.inputValue())) continue;
      const kind = (await input.getAttribute('data-type')) ?? type;
      const mode = (await input.getAttribute('inputmode')) ?? '';
      const amount = mode === 'numeric' || mode === 'decimal' ? '3' : 'Synthetic answer';
      await input.fill(VALUES[kind] ?? VALUES[type] ?? amount);
    }
    for (const area of await root.locator('textarea:visible').all()) {
      if (!(await area.inputValue())) await area.fill('Synthetic details.');
    }
    for (const select of await root.locator('select:visible').all()) {
      const first = (await select.locator('option').first().textContent()) ?? '';
      if (/Add another/.test(first)) continue;
      if (!(await select.inputValue())) await select.selectOption({ index: 1 });
    }
  }
}

export async function continueForm(page: Page) {
  const line = page.getByTestId('step-line');
  const before = await line.innerText();
  await page.getByTestId('intake-next').click();
  await expect(line).not.toHaveText(before, { timeout: 30_000 });
}

/** Fills and continues until the step's name matches. */
export async function goToStep(page: Page, name: RegExp) {
  const line = page.getByTestId('step-line');
  for (let i = 0; i < 6 && !name.test(await line.innerText()); i += 1) {
    await fillRest(page);
    await continueForm(page);
  }
  await expect(line).toHaveText(name);
}
