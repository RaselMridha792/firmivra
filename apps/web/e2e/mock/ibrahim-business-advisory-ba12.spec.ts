import { expect, test } from '@playwright/test';

// Business Advisory Review 3 BA-12 (Acceptance review), in mock mode: the client's figures say
// where they came from and how old they are, and the Business Health Score is the weighted mean
// of the factors its dialog states (mocks/business-advisory.ts). The API's own checks are in
// apps/api/test/e2e/advisory.e2e.test.ts and apps/api/test/unit/advisory.test.ts.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const marcus = `http://app.localhost:${port}/business-advisory/clients/0199c0f1-a200-7000-8000-000000000001`;

test('BA-12: revenue and profit name their source and as-of date', async ({ page }) => {
  await page.goto(marcus);
  for (const id of ['kpi-revenue', 'kpi-profit']) {
    const source = page.getByTestId(id).getByTestId('kpi-source');
    await expect(source).toBeVisible({ timeout: 60_000 });
    await expect(source).toContainText(
      /^(Manual|Bookkeeping|Payroll|Bank \/ Integration|Uploaded) · as of /,
    );
  }
});

test('BA-12: the health score is the weighted mean of the factors it states', async ({ page }) => {
  await page.goto(marcus);
  const kpi = page.getByTestId('kpi-health');
  await expect(kpi).toContainText('/ 100', { timeout: 60_000 });
  const shown = Number((await kpi.innerText()).match(/(\d+) \/ 100/)![1]);
  await kpi.getByRole('button', { name: 'How it works' }).click();
  const rows = page.getByTestId('health-dialog').getByRole('listitem');
  const factors = await rows.evaluateAll((items) =>
    items.map((li) => {
      const cells = li.querySelectorAll(':scope > span');
      return { weight: cells[1]?.textContent ?? '', value: cells[2]?.textContent ?? '' };
    }),
  );
  expect(factors.length).toBeGreaterThan(0);
  const counted = factors
    .filter((f) => f.value !== 'No data')
    .map((f) => ({ weight: parseFloat(f.weight), value: Number(f.value) }));
  expect(factors.reduce((n, f) => n + parseFloat(f.weight), 0)).toBe(100);
  const total = counted.reduce((n, f) => n + f.weight, 0);
  const expected = Math.round(counted.reduce((n, f) => n + f.weight * f.value, 0) / total);
  expect(shown).toBe(expected);
});
