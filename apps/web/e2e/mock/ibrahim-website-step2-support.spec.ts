import { expect, type Page, test } from '@playwright/test';

// FIR-70 H13: Help & Support, and Request Support sent through POST /public/inquiries.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;
const kept = (page: Page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem('fv-mock-inquiries') ?? '[]') as unknown[]);

test.describe('Website H13: Help & Support', () => {
  test('opens from the header with its title, hero and topics', async ({ page }) => {
    await page.goto(site('/'));
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Help & Support' })
      .click();
    await expect(page).toHaveURL(/\/support$/);
    await expect(page).toHaveTitle('Help & Support | Firmivra');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Help & Support');
    await expect(
      page.getByRole('heading', { name: 'What can we help you clarify?' }),
    ).toBeVisible();
    await expect(
      page.getByRole('tablist', { name: 'Support topics' }).getByRole('tab'),
    ).toHaveCount(5);
  });

  test('a topic tab shows its details; arrows, Home and End move between topics', async ({
    page,
  }) => {
    await page.goto(site('/support'));
    const panel = page.getByRole('tabpanel');
    const first = page.getByRole('tab', { name: /Getting started/ });
    await expect(first).toHaveAttribute('aria-selected', 'true');
    await expect(
      panel.getByRole('heading', { name: 'A clear starting point for your firm.' }),
    ).toBeVisible();

    await page.getByRole('tab', { name: /Billing/ }).click();
    await expect(panel).toHaveAccessibleName(/Billing/);
    await expect(
      panel.getByRole('heading', { name: 'Clarity without sensitive financial details.' }),
    ).toBeVisible();
    await panel.getByRole('link', { name: 'Packages & Pricing' }).click();
    await expect(page).toHaveURL(/\/pricing$/);

    await page.goto(site('/support'));
    await first.focus();
    await page.keyboard.press('ArrowRight');
    const access = page.getByRole('tab', { name: /Account access/ });
    await expect(access).toBeFocused();
    await expect(access).toHaveAttribute('aria-selected', 'true');
    await expect(
      panel.getByText(
        'Do not share passwords, one-time codes, recovery links or other sign-in secrets.',
      ),
    ).toBeVisible();
    await page.keyboard.press('End');
    await expect(page.getByRole('tab', { name: /Technical help/ })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(first).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab', { name: /Technical help/ })).toBeFocused();
    await page.keyboard.press('Home');
    await expect(first).toHaveAttribute('aria-selected', 'true');
  });

  test('links lead to the FAQ and Contact Us', async ({ page }) => {
    await page.goto(site('/support'));
    await page.getByRole('link', { name: 'Browse FAQ' }).click();
    await expect(page).toHaveURL(/\/faq$/);
    await page.goto(site('/support'));
    await expect(page.getByRole('link', { name: 'Contact options' })).toHaveAttribute(
      'href',
      '/contact',
    );
    await page.getByRole('link', { name: 'Frequently asked questions' }).click();
    await expect(page).toHaveURL(/\/faq$/);
  });

  test('fits at 390 px without sideways scroll', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(site('/support'));
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await expect(page.getByRole('tab', { name: /Technical help/ })).toBeVisible();
  });

  test("a topic's Request Support starts on that category, reviews and sends", async ({ page }) => {
    await page.goto(site('/support'));
    await page.getByRole('tab', { name: /Billing/ }).click();
    const opener = page.getByRole('button', { name: 'Request Support about Billing' });
    await opener.click();
    const dialog = page.locator('#support-request-dialog');
    await expect(dialog).toHaveAccessibleName('Let’s outline the question.');
    await expect(dialog.getByLabel('Category')).toHaveValue('billing');
    await expect(dialog.getByLabel('Category')).toBeFocused();

    await dialog.getByRole('button', { name: 'Review support request' }).click();
    await expect(dialog.getByText('Enter your name.')).toBeVisible();
    await expect(dialog.getByText('Enter your question.')).toBeVisible();
    await expect(dialog.getByLabel('Name')).toBeFocused();

    await dialog.getByLabel('Name').fill('Taylor Example');
    await dialog.getByLabel('Email', { exact: true }).fill('taylor@example.com');
    await dialog.getByLabel('Question').fill('Where is my last invoice?');
    await dialog.getByRole('button', { name: 'Review support request' }).click();
    await expect(
      dialog.getByRole('heading', { name: 'Check your support request.' }),
    ).toBeFocused();
    await expect(dialog).toContainText('Billing');
    await dialog.getByRole('button', { name: 'Send support request' }).click();
    await expect(dialog.getByRole('heading', { name: 'Support request sent.' })).toBeFocused();
    expect(await kept(page)).toEqual([
      {
        kind: 'SUPPORT',
        category: 'billing',
        name: 'Taylor Example',
        email: 'taylor@example.com',
        message: 'Where is my last invoice?',
      },
    ]);
    await dialog.getByRole('button', { name: 'Back to support' }).click();
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('the hero and closing Request Support use the selected topic; a failed send says so', async ({
    page,
  }) => {
    await page.addInitScript(() =>
      sessionStorage.setItem('fv-mock-fail', 'publicInquiries.create'),
    );
    await page.goto(site('/support'));
    await page.getByRole('tab', { name: /Workspace/ }).click();
    const buttons = page.getByRole('button', { name: 'Request Support', exact: true });
    await expect(buttons).toHaveCount(2);
    await buttons.first().click();
    const dialog = page.locator('#support-request-dialog');
    await expect(dialog.getByLabel('Category')).toHaveValue('workspace');
    await dialog.getByLabel('Name').fill('Taylor Example');
    await dialog.getByLabel('Email', { exact: true }).fill('taylor@example.com');
    await dialog.getByLabel('Question').fill('A view is missing.');
    await dialog.getByRole('button', { name: 'Review support request' }).click();
    await dialog.getByRole('button', { name: 'Send support request' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'Your support request could not be sent. Please try again.',
    );
    await page.keyboard.press('Escape');
    await buttons.last().click();
    await expect(dialog.getByLabel('Category')).toHaveValue('workspace');
    await expect(dialog.getByLabel('Name')).toHaveValue('');
  });
});
