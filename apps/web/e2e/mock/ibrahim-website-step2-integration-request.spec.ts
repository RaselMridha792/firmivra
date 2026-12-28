import { expect, type Page, test } from '@playwright/test';

// FIR-70 H08: Request a Custom Integration on the home page, sent through POST /public/inquiries
// and shown in Super Admin > Integrations > Requests ("From the website").
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;
const admin = (path: string) => `http://admin.localhost:${port}${path}`;

const kept = (page: Page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem('fv-mock-inquiries') ?? '[]') as unknown[]);

const open = async (page: Page) => {
  await page.goto(site('/'));
  const opener = page.getByRole('button', { name: 'Request a Custom Integration' });
  await opener.click();
  const dialog = page.locator('#integrations-dialog');
  await expect(dialog).toHaveAccessibleName('What would you like to connect?');
  return { opener, dialog };
};

test.describe('Website H08: Request a Custom Integration', () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  test('asks for the required fields, the account email unless there is no account yet', async ({
    page,
  }) => {
    const { dialog } = await open(page);
    await expect(dialog.getByLabel('First name')).toBeFocused();
    await dialog.getByRole('button', { name: 'Review request' }).click();
    for (const text of [
      'Enter your first name.',
      'Enter your last name.',
      'Enter a valid email address.',
      'Enter the email of your Firmivra account.',
      'Enter the product or platform name.',
      'Describe the product and the connection you need.',
    ]) {
      await expect(dialog.getByText(text, { exact: true })).toBeVisible();
    }
    await expect(dialog.getByLabel('First name')).toBeFocused();

    const toggle = dialog.getByRole('switch', { name: "I don't have a Firmivra account yet" });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.getByLabel('Firmivra account email')).toHaveCount(0);
    await expect(dialog.getByRole('status')).toHaveText(
      'New account request: no Firmivra account email is needed.',
    );
    expect(await kept(page)).toEqual([]);
  });

  test('review, edit, send: the request is kept and the status says sent', async ({ page }) => {
    const { opener, dialog } = await open(page);
    await dialog.getByLabel('First name').fill('Jordan');
    await dialog.getByLabel('Last name').fill('Sample');
    await dialog.getByLabel('Email', { exact: true }).fill('jordan@example.com');
    await dialog.getByLabel('Firmivra account email').fill('owner@example.com');
    await dialog.getByLabel('Product or platform name').fill('Example Ledger');
    await dialog.getByLabel('Product details and desired connection').fill('Sync invoices.');
    await dialog.getByLabel('Product website (optional)').fill('ledger.example');
    await dialog.getByRole('button', { name: 'Review request' }).click();
    await expect(dialog.getByText('Enter a website starting with https://.')).toBeVisible();
    await expect(dialog.getByLabel('Product website (optional)')).toBeFocused();
    await dialog.getByLabel('Product website (optional)').fill('https://ledger.example');
    await dialog.getByRole('button', { name: 'Review request' }).click();

    await expect(
      dialog.getByRole('heading', { name: 'Check your integration request.' }),
    ).toBeFocused();
    await expect(dialog).toContainText('Jordan Sample');
    await expect(dialog).toContainText('owner@example.com');
    await dialog.getByRole('button', { name: 'Edit request' }).click();
    await expect(dialog.getByLabel('Product or platform name')).toHaveValue('Example Ledger');
    await dialog.getByRole('button', { name: 'Review request' }).click();
    await dialog.getByRole('button', { name: 'Send request' }).click();

    await expect(dialog.getByRole('heading', { name: 'Request sent.' })).toBeFocused();
    expect(await kept(page)).toEqual([
      {
        kind: 'INTEGRATION_REQUEST',
        firstName: 'Jordan',
        lastName: 'Sample',
        email: 'jordan@example.com',
        noAccount: false,
        accountEmail: 'owner@example.com',
        productName: 'Example Ledger',
        details: 'Sync invoices.',
        websiteUrl: 'https://ledger.example',
      },
    ]);
    await dialog.getByRole('button', { name: 'Back to exploring' }).click();
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('a failed send says so and keeps the details', async ({ page }) => {
    await page.addInitScript(() =>
      sessionStorage.setItem('fv-mock-fail', 'publicInquiries.create'),
    );
    const { dialog } = await open(page);
    await dialog.getByLabel('First name').fill('Jordan');
    await dialog.getByLabel('Last name').fill('Sample');
    await dialog.getByLabel('Email', { exact: true }).fill('jordan@example.com');
    await dialog.getByRole('switch', { name: "I don't have a Firmivra account yet" }).click();
    await dialog.getByLabel('Product or platform name').fill('Example Ledger');
    await dialog.getByLabel('Product details and desired connection').fill('Sync invoices.');
    await dialog.getByRole('button', { name: 'Review request' }).click();
    await expect(dialog).toContainText('No account yet');
    await dialog.getByRole('button', { name: 'Send request' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'Your request could not be sent. Please try again.',
    );
  });
});

test.describe('Super Admin: Integrations > Requests, from the website', () => {
  test('lists website integration requests and marks one handled', async ({ page }) => {
    await page.goto(admin('/integrations/requests'));
    const section = page.getByRole('region', { name: 'From the website' });
    const table = section.getByRole('table', { name: 'Website integration requests' });
    await expect(table.getByRole('row', { name: /Jordan Sample/ })).toContainText(
      'Example Ledger',
      { timeout: 45_000 },
    );
    await expect(table.getByRole('row', { name: /Riley Placeholder/ })).toHaveCount(0);

    await table.getByRole('button', { name: 'View Jordan Sample’s integration request' }).click();
    const modal = page.getByRole('dialog', { name: 'Integration request' });
    await expect(modal).toContainText('owner@samplebooks.example.com');
    await expect(modal).toContainText('https://ledger.example.com');
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();

    await table.getByRole('button', { name: 'Mark handled for Avery Sample' }).click();
    await expect(table.getByRole('row', { name: /Avery Sample/ })).toHaveCount(0);
  });
});
