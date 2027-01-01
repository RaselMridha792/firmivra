import { expect, test, type Page } from '@playwright/test';

// R3-R02: an Engagement Agreement message template hands off to a Firm Sign template through the
// persisted esign_template_links record. "Use in Firm Sign" opens /firm-sign/new with the linked
// esign template id (not the message template id, which 404s), and Structure edits the mapping.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/templates`;
test.use({ viewport: { width: 1440, height: 1000 } });

const agreementLibrary = async (page: Page) => {
  await page.goto(`${base}/library/engagement-agreement`);
  await expect(page.getByTestId('library-page')).toBeVisible();
};

test('R3-R02: Use in Firm Sign opens the linked esign template, not a 404', async ({ page }) => {
  await agreementLibrary(page);
  const link = page.getByRole('link', { name: 'Use in Firm Sign Sample Engagement Agreement' });
  await expect(link).toBeVisible();
  const href = await link.getAttribute('href');
  expect(href).toMatch(/^\/firm-sign\/new\?templateId=/);
  // The Firm Sign template is the linked one, not the message template's own id; M09: that id
  // goes along only as the agreement the request's email comes from.
  const params = new URL(href!, 'http://x').searchParams;
  expect(params.get('templateId')).not.toContain('0199c0f0-7100');
  expect(params.get('agreement')).toContain('0199c0f0-7100');
  await link.click();
  await expect(page).toHaveURL(/\/firm-sign\/new\?templateId=/);
  await expect(page.getByText('New signature request', { exact: false }).first()).toBeVisible();
});

test('R3-R02: the editor Structure panel edits the Firm Sign link and field mapping', async ({
  page,
}) => {
  await agreementLibrary(page);
  await page.getByTestId('template-link').first().click();
  await expect(page.getByTestId('structure-panel')).toBeVisible();
  const panel = page.getByTestId('esign-link-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel('Firm Sign template')).toBeVisible();
  await expect(panel.getByLabel('Mapping source 1')).toHaveValue('Client Name');
  await expect(panel.getByLabel('Mapping target 1')).toHaveValue('Signer Name');
  await panel.getByRole('button', { name: 'Add mapping' }).click();
  await panel.getByLabel('Mapping source 2').fill('Client Email');
  await panel.getByLabel('Mapping target 2').fill('Signer Email');
  await panel.getByRole('button', { name: 'Save Firm Sign link' }).click();
  await expect(panel.getByLabel('Mapping source 2')).toHaveValue('Client Email');
});

test('R3-R02: a new agreement says to save it before choosing its Firm Sign template', async ({
  page,
}) => {
  await page.goto(`${base}/new?kind=ENGAGEMENT_AGREEMENT`);
  await expect(page.getByTestId('esign-link-save-first')).toContainText(
    'Save this agreement first',
  );
});
