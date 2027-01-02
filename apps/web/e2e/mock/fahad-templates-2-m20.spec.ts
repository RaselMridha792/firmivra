import { expect, test } from '@playwright/test';

// Templates M20: the Audit Log records each use of a template (`message_template.used`) and has a
// Templates view (every `message_template.` action); the entry names the template and opens it.
// The mock adds the use only when a spec asks (sessionStorage 'firmivra-mock:audit-template-use'),
// so the other audit specs keep their nine entries. Synthetic data, mock mode, as the Owner.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const TEMPLATE = '0199b6f2-0000-7000-8000-0000000000e1';

test('M20: the Templates view lists a template use, named and linked to the template', async ({
  page,
}) => {
  await page.addInitScript(() =>
    window.sessionStorage.setItem('firmivra-mock:audit-template-use', '1'),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/audit-log'));
  const rows = page.getByRole('table', { name: 'Audit log' }).locator('tbody tr');
  await expect(rows).toHaveCount(10, { timeout: 60_000 });

  const area = page
    .getByRole('navigation', { name: 'Audit log areas' })
    .getByRole('button', { name: 'Templates' });
  await area.click();
  await expect(area).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('message_template.used');
  await expect(rows.first()).toContainText('Appointment Reminder Text');
  const link = rows.first().getByRole('link', { name: 'Open message template' });
  await expect(link).toHaveAttribute('href', new RegExp(`/templates/${TEMPLATE}/edit`));
  // Only the words' source is recorded: never the words themselves.
  await expect(rows.first()).not.toContainText('Hello');
});
