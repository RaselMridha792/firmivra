import { expect, test } from '@playwright/test';

// FIR-70 H03: "Less friction. More focus." tool-stack comparison and its two toggles.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;

test.describe('Website H03: tool-stack comparison', () => {
  test('Tax & Accounting is shown first: 10 listed tools, 4 in the connected setup', async ({
    page,
  }) => {
    await page.goto(site('/'));
    const section = page.getByRole('region', { name: /Your work is connected/ });
    await expect(section).toContainText('Less friction. More focus.');
    const tax = section.getByRole('tab', { name: 'Tax & Accounting' });
    await expect(tax).toHaveAttribute('aria-selected', 'true');
    const panel = section.getByRole('tabpanel');
    await expect(
      panel.getByRole('heading', { name: 'Tax & Accounting: example tool stack' }),
    ).toBeVisible();
    await expect(
      panel.getByRole('list', { name: 'Assumed separate tools' }).getByRole('listitem'),
    ).toHaveCount(10);
    await expect(
      panel.getByRole('list', { name: 'Specialist tools retained in the planned example' }),
    ).toContainText('Accounting ledger');
    await expect(section.getByRole('status')).toHaveText(
      '6 fewer separate tools/services in this scenario: seven workspace apps become one, while 3 specialist tools/services remain.',
    );
  });

  test('Professional Services switches the lists, the counts and the status line', async ({
    page,
  }) => {
    await page.goto(site('/'));
    const section = page.getByRole('region', { name: /Your work is connected/ });
    await section.getByRole('tab', { name: 'Professional Services' }).click();
    const panel = section.getByRole('tabpanel');
    await expect(
      panel.getByRole('heading', { name: 'Professional Services: example tool stack' }),
    ).toBeVisible();
    await expect(
      panel.getByRole('list', { name: 'Assumed separate tools' }).getByRole('listitem'),
    ).toHaveCount(9);
    await expect(panel).toContainText('Specialist service software');
    await expect(panel).not.toContainText('Accounting ledger');
    await expect(section.getByRole('status')).toContainText(
      'while 2 specialist tools/services remain.',
    );

    // Back with the keyboard: arrow keys move between the two toggles.
    await section.getByRole('tab', { name: 'Professional Services' }).press('ArrowLeft');
    await expect(section.getByRole('tab', { name: 'Tax & Accounting' })).toBeFocused();
    await expect(section.getByRole('status')).toContainText(
      'while 3 specialist tools/services remain.',
    );
  });

  test('keeps the "not measured savings" disclaimers and links to pricing', async ({ page }) => {
    await page.goto(site('/'));
    const section = page.getByRole('region', { name: /Your work is connected/ });
    await expect(section).toContainText('not measured industry averages');
    await expect(section).toContainText(
      'These are not tested configurations, measured savings or guaranteed tool-count reductions.',
    );
    await expect(section).toContainText('What the estimates do—and do not—count');
    await expect(section.getByRole('link', { name: 'View Plans & Pricing' })).toHaveAttribute(
      'href',
      '/pricing',
    );
  });
});
