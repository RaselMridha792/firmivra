import { expect, test, type Page } from '@playwright/test';

// Reports Review 3 Item 5: saving an edited definition, from the page or from the leave warning,
// changes the same report; Save As makes a copy. Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

const saved = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(window.sessionStorage.getItem('firmivra-mock:saved-reports') ?? '[]') as {
        id: string;
        name: string;
        definition: {
          groupBy: string | null;
          showDataLabels: boolean;
          filters: { conditions: { field: string; op: string; value: unknown }[] };
        };
      }[],
  );

test('Save in the leave warning updates the same report; Save As makes a copy (Item 5)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  // A saved report with a money filter and data labels.
  await page.goto(`${base}/revenue-summary`);
  await page.getByRole('switch', { name: 'Show data labels' }).click();
  await page.getByRole('button', { name: 'More Filters' }).click();
  const more = page.getByTestId('more-filters');
  await more.getByRole('button', { name: /Add Filter/ }).click();
  await more.getByLabel('Field').selectOption({ label: 'Amount Collected' });
  await more.getByLabel('Condition').selectOption({ label: 'Greater Than' });
  await more.getByRole('textbox').fill('500.50');
  await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();
  await page.getByTestId('report-actions').getByRole('button', { name: 'Save Report' }).click();
  await page.getByRole('dialog').getByLabel('Report name').fill('Monthly Money');
  await page.getByRole('dialog').getByRole('button', { name: 'Save Report' }).click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  const id = page.url().split('/').pop()!;

  // Edit it, then leave by the breadcrumb: the warning's Save keeps the report's own name and id.
  await page.getByRole('link', { name: 'Edit Definition' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Monthly Money');
  await page.getByTestId('step-4').getByLabel('Group By').selectOption({ label: 'Client' });
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
  await crumbs.getByRole('link', { name: 'Reports', exact: true }).click();
  const warning = page.getByRole('dialog', { name: 'Unsaved changes' });
  await expect(warning.getByTestId('unsaved-save')).toHaveText('Save Changes');
  await warning.getByTestId('unsaved-save').click();
  await page.waitForURL(/\/reports$/);
  let list = await saved(page);
  expect(list.map((r) => [r.id, r.name])).toEqual([[id, 'Monthly Money']]);
  expect(list[0]!.definition.groupBy).toBe('client');
  // The parts the builder does not show, and the filter's amount, are as they were.
  expect(list[0]!.definition.showDataLabels).toBe(true);
  expect(list[0]!.definition.filters.conditions).toContainEqual({
    field: 'amount',
    op: 'GREATER_THAN',
    value: 50_050,
  });

  // A filter that does not fit keeps the person here with the reason.
  await page.goto(`${base}/builder?edit=${id}`);
  const amount = page.getByTestId('step-3').getByTestId('filter-row-1').getByRole('textbox');
  await expect(amount).toHaveValue('500.50');
  await amount.fill('abc');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByText('Fix the filters that do not fit, then save.')).toBeVisible();
  await amount.fill('600');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await page.waitForURL(new RegExp(`/reports/${id}$`));

  // Save As starts with a copy's name and leaves the first report alone.
  await page.getByRole('link', { name: 'Edit Definition' }).click();
  // The report's page has a Save As too: wait for the builder.
  await expect(amount).toHaveValue('600');
  await page.getByRole('button', { name: 'Save As' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save As' });
  await expect(dialog.getByLabel('Report name')).toHaveValue('Monthly Money (Copy)');
  await dialog.getByRole('button', { name: 'Save Copy' }).click();
  await page.waitForURL(
    (u) => /\/reports\/[0-9a-f-]{36}$/.test(u.pathname) && !u.pathname.endsWith(id),
  );
  list = await saved(page);
  expect(list.map((r) => r.name).sort()).toEqual(['Monthly Money', 'Monthly Money (Copy)']);
  expect(list.find((r) => r.id === id)!.definition.filters.conditions).toContainEqual({
    field: 'amount',
    op: 'GREATER_THAN',
    value: 60_000,
  });
});
