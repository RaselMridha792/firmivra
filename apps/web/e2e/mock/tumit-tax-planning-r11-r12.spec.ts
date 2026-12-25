// Tax Planning Review 3 R11 and R12, in mock mode. R11: the client's approval is recorded for the
// version sent last, with its date and method; an earlier version is never approved in its place.
// R12: the client sees what the firm asked (also about a plan not sent yet) and answers it in the
// portal; the missing information moves the plan to Needs Review, and opening it for work is In
// Progress. Firm side as an Owner, portal as client Jamie. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const firm = `http://app.localhost:${port}/tax-planning`;
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const year = new Date().getUTCFullYear();

const openPlan = async (page: Page, client: string, plan: string) => {
  await page.goto(`${firm}/clients`);
  await page.getByTestId('tp-clients').getByLabel('Search clients').fill(client);
  await page.getByRole('link', { name: plan }).click();
  await expect(page.getByTestId('plan-workflow')).toBeVisible();
};
const action = (page: Page, name: string) =>
  page.getByTestId('workflow-actions').getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog');

test('R11: the approval is of the version sent last, with its date and method', async ({
  page,
}) => {
  await openPlan(page, 'Davis', `${year} S-Corp Review`);
  const editor = page.getByTestId('plan-editor');
  await expect(editor).toContainText('Awaiting Client Review');
  await expect(page.getByTestId('workflow-owner')).toHaveText('The client');
  // Nothing moves on before the client's approval.
  await expect(action(page, 'Mark Implemented')).toHaveCount(0);
  await expect(action(page, 'Deliver to Client')).toHaveCount(0);

  await action(page, 'Record Client Approval').click();
  const d = page.getByTestId('approval-dialog');
  const version = d.getByLabel('Approved version *');
  await expect(version).toHaveValue('1');
  // Only the version sent last is offered.
  await expect(version.getByRole('option')).toHaveCount(1);
  await expect(d).toContainText('An earlier version is not approved in its place.');
  const record = dialog(page).getByRole('button', { name: 'Record Approval' });
  // The method is chosen, never assumed (the manual approval method screen, R11-R12).
  await expect(d.getByLabel('Approval method *')).toHaveValue('');
  await d.getByLabel('How it was approved *').fill('Confirmed on a call (fake).');
  await record.click();
  await expect(d).toContainText('Choose how the approval reached the firm');
  await d.getByLabel('Approval method *').selectOption('PHONE');
  await record.click();
  await expect(page.getByText('Client approval recorded.')).toBeVisible();
  await expect(editor).toContainText('Client Approved');
  await page.getByText(/^Readiness checklist/).click();
  const approvals = page.getByTestId('plan-approvals');
  await expect(approvals).toContainText('Version 1 approved');
  await expect(approvals).toContainText('documented manual approval');
  await expect(approvals.getByTestId('approval-method')).toContainText('Phone');
  await expect(approvals).toContainText('Confirmed on a call (fake).');
  // Approval, implementation and delivery stay apart.
  await expect(action(page, 'Mark Implemented')).toBeVisible();
  await expect(action(page, 'Deliver to Client')).toBeVisible();
});

test('R12: the firm asks for specific information, and the answer is kept with when it came', async ({
  page,
}) => {
  await openPlan(page, 'Mitchell', `${year} Tax Plan`);
  const editor = page.getByTestId('plan-editor');
  await expect(editor).toContainText('In Progress');
  await action(page, 'Request Information').click();
  await page
    .getByTestId('request-dialog')
    .getByLabel('What you need *')
    .fill('Your child care costs (fake).');
  await dialog(page).getByRole('button', { name: 'Send Request' }).click();
  await expect(page.getByText('Request sent to the client by a portal message.')).toBeVisible();
  await expect(editor).toContainText('In Progress');

  // Open the checklist first: a reload after each action keeps it closed again.
  await page.getByText(/^Readiness checklist/).click();
  const requests = page.getByTestId('plan-requests');
  await requests.getByRole('button', { name: 'Mark Answered' }).click();
  await page.getByTestId('answer-dialog').getByLabel('The answer *').fill('$4,200 (fake).');
  await dialog(page).getByRole('button', { name: 'Mark Answered' }).click();
  await expect(requests).toContainText('Answer: $4,200 (fake). · answered');
});

test("R12: the firm's requests show in the portal, also for a plan not sent yet, and the client answers", async ({
  page,
}) => {
  await page.goto(portal('/lvp/tax-plans'));
  const asked = page.getByTestId('firm-request');
  await expect(asked).toHaveCount(2, { timeout: 60_000 });
  const information = asked.filter({ hasText: 'child care' });
  await expect(information).toContainText('Information');
  await expect(information).toContainText('Waiting for your answer');
  await expect(information.getByRole('link', { name: '2026 Tax Strategy (sample)' })).toBeVisible();
  // A plan the firm has not sent: its year only, no name and no link.
  const document = asked.filter({ hasText: 'retirement account statement' });
  await expect(document).toContainText('Your 2027 tax plan');
  await expect(document.getByRole('link')).toHaveCount(0);
  await expect(page.getByTestId('tax-plan-row')).toHaveCount(3);

  await document.getByRole('button', { name: 'Answer' }).click();
  const d = page.getByRole('dialog', { name: 'Answer Your Firm' });
  await expect(d).toContainText('retirement account statement');
  const send = d.getByRole('button', { name: 'Send Answer' });
  await expect(send).toBeDisabled();
  await expect(d.getByLabel('Document (optional)')).toBeVisible();
  await expect(d.getByRole('link', { name: 'Upload it in Documents' })).toBeVisible();
  await d.getByLabel('Your answer').fill('It is in my documents (fake).');
  await send.click();
  await expect(d).toHaveCount(0);
  await expect(page.getByTestId('plans-notice')).toHaveText('Your answer was sent to the firm.');
  await expect(document).toContainText('Answered');
  await expect(document).toContainText('Your answer');
  await expect(document).toContainText('It is in my documents (fake).');
  await expect(document.getByRole('button', { name: 'Answer' })).toHaveCount(0);
  await expect(information.getByRole('button', { name: 'Answer' })).toBeVisible();
});

test('R12: an answer on the plan sends it to the firm, and the version sent stays up for approval', async ({
  page,
}) => {
  await page.goto(portal('/lvp/tax-plans'));
  await page
    .getByTestId('tax-plan-row')
    .filter({ hasText: '2026 Tax Strategy (sample)' })
    .getByRole('link')
    .click();
  await expect(page.getByTestId('page-title')).toHaveText('2026 Tax Strategy (sample)', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('tax-plan-header')).toContainText('Awaiting your review');
  const asked = page.getByTestId('firm-request');
  await expect(asked).toHaveCount(1);
  await asked.getByRole('button', { name: 'Answer' }).click();
  const d = page.getByRole('dialog', { name: 'Answer Your Firm' });
  // A written answer: no document to choose.
  await expect(d.getByLabel('Document (optional)')).toHaveCount(0);
  await d.getByLabel('Your answer').fill('$4,200 for the year (fake).');
  await d.getByRole('button', { name: 'Send Answer' }).click();
  await expect(d).toHaveCount(0);
  await expect(page.getByTestId('plan-notice')).toHaveText('Your answer was sent to the firm.');
  await expect(page.getByTestId('tax-plan-header')).toContainText('Your request is with the firm');
  await expect(asked).toContainText('Answered');
  await expect(asked).toContainText('Your answer');
  await expect(page.getByTestId('plan-requests')).toContainText('Information · Sent');
  await expect(page.getByRole('button', { name: 'Approve Plan' })).toBeVisible();
});

test("R12: a client's information recorded by staff moves the plan to Needs Review; Start Revision opens it", async ({
  page,
}) => {
  await openPlan(page, 'Davis', `${year} S-Corp Review`);
  const editor = page.getByTestId('plan-editor');
  await action(page, "Record Client's Request").click();
  await page
    .getByTestId('request-dialog')
    .getByLabel('The client asked for')
    .selectOption('INFORMATION');
  await page
    .getByTestId('request-dialog')
    .getByLabel('Their request *')
    .fill('The client sent the missing K-1 figures (fake).');
  await dialog(page).getByRole('button', { name: 'Record Request' }).click();
  await expect(editor).toContainText('Needs Review');
  await expect(page.getByTestId('workflow-next')).toContainText('start the revision');
  await expect(action(page, 'Send to Client')).toHaveCount(0);
  await action(page, 'Start Revision').click();
  await expect(page.getByText('Revision started: the plan is In Progress.')).toBeVisible();
  await expect(editor).toContainText('In Progress');
});
