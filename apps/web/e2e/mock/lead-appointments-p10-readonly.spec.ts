import { expect, type Page, test } from '@playwright/test';

// Appointments Review 4 (P10): "Read Only users can view appointments but creating or editing a
// test appointment is blocked." The API already refuses every write for Read Only (403); the
// screens now offer only what the member's grants allow. Mock mode (the mocks answer as the API).
// The mock signs in only as Owner, Admin or Staff, so a role's grants are given exactly through
// sessionStorage `fv-mock-grants` (lib/mock.ts): Read Only's grid is APPOINTMENTS VIEW and no
// MESSAGES or INTAKE_FORMS (packages/types/src/team/permissions.ts); a Tax Preparer's appointments
// grid is VIEW and CREATE.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const appointment = '0199c0b0-0a10-7000-8000-000000000001';

test.describe.configure({ timeout: 120_000 });

const grants = (page: Page, value: Record<string, string[]>) =>
  page.addInitScript(
    (v) => window.sessionStorage.setItem('fv-mock-grants', v),
    JSON.stringify(value),
  );

async function openDetail(page: Page) {
  await page.goto(app(`/calendar/${appointment}`));
  await expect(page.getByTestId('page-title')).toHaveText('Appointment Details', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('detail-summary')).toBeVisible();
}

test('Read Only views an appointment and is offered no change', async ({ page }) => {
  await grants(page, { APPOINTMENTS: ['VIEW'], MESSAGES: [], INTAKE_FORMS: [] });
  await openDetail(page);
  // Shown once the grants have loaded: the checks below are not passed by a loading screen.
  await expect(page.getByTestId('detail-view-only')).toHaveText(
    'You can view this appointment. Changing it needs permission to edit appointments.',
  );
  const actions = page.getByTestId('detail-actions');
  await expect(actions.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  await expect(actions.getByRole('button', { name: 'Confirm' })).toHaveCount(0);
  await expect(actions.getByRole('button', { name: 'Send Reminder' })).toHaveCount(0);
  await expect(actions.getByRole('link', { name: 'Send Message' })).toHaveCount(0);
  await expect(page.getByTestId('detail-close')).toHaveCount(0);
  await expect(page.getByLabel('Add a note (internal)')).toHaveCount(0);
  await expect(page.getByTestId('send-intake')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('p10-readonly-detail.png') });

  await page.goto(app('/calendar/list'));
  await expect(page.getByTestId('appointments-toolbar')).toBeVisible({ timeout: 60_000 });
  // The grants answer after the mock's 250 ms delay; wait well past it before checking absence.
  await page.waitForTimeout(1500);
  await expect(page.getByRole('link', { name: 'New Appointment', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Schedule New Appointment' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Send Appointment Reminders' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Manage Appointment Types' })).toBeVisible();
});

test('the Owner still has every action', async ({ page }) => {
  await openDetail(page);
  const actions = page.getByTestId('detail-actions');
  await expect(actions.getByRole('link', { name: 'Edit' })).toBeVisible();
  await expect(page.getByTestId('detail-view-only')).toHaveCount(0);
  await expect(actions.getByRole('button', { name: 'Send Reminder' })).toBeVisible();
  await expect(page.getByTestId('detail-close')).toBeVisible();
  await expect(
    page.getByTestId('detail-close').getByRole('button', { name: 'Mark Completed' }),
  ).toBeVisible();
  await expect(page.getByLabel('Add a note (internal)')).toBeVisible();

  await page.goto(app('/calendar/list'));
  await expect(page.getByRole('link', { name: 'New Appointment', exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole('link', { name: 'Schedule New Appointment' })).toBeVisible();
});

test('a Tax Preparer (view and act, no edit) closes appointments but has no Edit', async ({
  page,
}) => {
  await grants(page, { APPOINTMENTS: ['VIEW', 'CREATE'] });
  await openDetail(page);
  await expect(
    page.getByTestId('detail-actions').getByRole('button', { name: 'Send Reminder' }),
  ).toBeVisible();
  await expect(page.getByTestId('detail-actions').getByRole('link', { name: 'Edit' })).toHaveCount(
    0,
  );
  await expect(page.getByTestId('detail-view-only')).toHaveCount(0);
  await expect(page.getByTestId('detail-close')).toBeVisible();
});
