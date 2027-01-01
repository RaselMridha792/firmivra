// Octavia's Leads Review 3, Red-N2: after Convert to Client, the Complete step shows the new
// client's name and number, links to the client and to the original lead, and for each kind of
// history whether it moved, had nothing to move, was not selected, or could not move (and why).
// Mock mode, as the Owner, on Bruno Sandoval. Synthetic data only.
import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const leadId = '0199c0c0-0a00-7000-8000-000000000003';
const lead = `http://app.localhost:${port}/leads/${leadId}`;

test('Red-N2: the receipt names the client and lead, links both, and says what came of each category', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${lead}/convert`);
  const next = page.getByRole('button', { name: /Review & Continue/ });
  await expect(
    page.getByTestId('convert-lead-client-fields').getByLabel('Full Name *'),
  ).toHaveValue('Bruno Sandoval', { timeout: 60_000 });
  await next.click();
  await expect(page).toHaveURL(`${lead}/convert/details`);
  await next.click();
  await expect(page).toHaveURL(`${lead}/convert/portal`);
  await page
    .getByTestId('convert-lead-carry-over')
    .getByRole('checkbox', { name: 'Notes' })
    .uncheck();
  await next.click();
  await expect(page).toHaveURL(`${lead}/convert/review`);
  await page.getByRole('button', { name: /Convert to Client/ }).click();
  await expect(page).toHaveURL(new RegExp(`/leads/${leadId}/convert/done`));

  const receipt = page.getByTestId('conversion-receipt');
  await expect(receipt.getByTestId('receipt-client')).toHaveText(/^Bruno Sandoval \(CL-\d+\)$/, {
    timeout: 60_000,
  });
  await expect(receipt.getByTestId('receipt-lead')).toHaveText(/^Bruno Sandoval \(LD-\d+\)$/);
  await expect(receipt.getByRole('link', { name: 'Open the client' })).toHaveAttribute(
    'href',
    /^\/clients\/[0-9a-f-]{36}$/,
  );
  await expect(receipt.getByRole('link', { name: 'Open the original lead' })).toHaveAttribute(
    'href',
    `/leads/${leadId}`,
  );
  const items = receipt
    .getByRole('list', { name: 'What moved to the client' })
    .getByRole('listitem');
  await expect(items).toHaveCount(10);
  await expect(receipt.getByTestId('receipt-contactInfo')).toContainText('Moved to the client');
  await expect(receipt.getByTestId('receipt-notes')).toContainText('Not selected');
  await expect(receipt.getByTestId('receipt-notes')).toContainText('it stays on the lead');
  // Follow-ups never move (a client has none): the row says so, or that there were none.
  await expect(receipt.getByTestId('receipt-followUps')).toContainText(
    /Could not move: a client has no follow-up steps|The lead had no unfinished follow-ups/,
  );
  await page.screenshot({
    path: test.info().outputPath('conversion-receipt-1440.png'),
    fullPage: true,
  });

  await page.setViewportSize({ width: 375, height: 812 });
  await expect(receipt).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await receipt.screenshot({ path: test.info().outputPath('conversion-receipt-375.png') });
});
