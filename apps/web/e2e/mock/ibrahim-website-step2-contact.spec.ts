import { expect, type Page, test } from '@playwright/test';

// FIR-70 H12: Contact Us. The contact form and Request a Call are sent through
// POST /public/inquiries; Super Admin reads them in Leads & CRM > Website Inquiries.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;
const admin = (path: string) => `http://admin.localhost:${port}${path}`;
const KEPT = 'fv-mock-inquiries';

const kept = (page: Page) =>
  page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? '[]') as unknown[], KEPT);

test.describe('Website H12: Contact Us', () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  test('the page shows the ways to connect, the address, and the header link works', async ({
    page,
  }) => {
    await page.goto(site('/'));
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Contact Us', exact: true })
      .click();
    await expect(page).toHaveURL(site('/contact'));
    await expect(page).toHaveTitle('Contact Us | Firmivra');
    await expect(page.getByRole('heading', { level: 1, name: 'CONTACT FIRMIVRA' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Start your way.' })).toBeVisible();
    for (const name of ['Email us', 'Click to Chat', 'Request a Demo']) {
      await expect(page.getByRole('button', { name })).toBeVisible();
    }
    await expect(page.getByRole('heading', { name: 'More ways to connect.' })).toBeVisible();
    await expect(page.getByText('1393 Duncan Lane, Unit 100, Auburn, GA 30011')).toBeVisible();
    await expect(page.getByRole('link', { name: 'About Firmivra' })).toHaveAttribute(
      'href',
      '/about',
    );
    await expect(page.getByRole('link', { name: 'Read the FAQ' })).toHaveAttribute('href', '/faq');
  });

  test('a department opens its phone details with a number to call; focus comes back', async ({
    page,
  }) => {
    await page.goto(site('/contact'));
    const opener = page.getByRole('button', { name: /View phone details for Billing/ });
    await opener.click();
    const dialog = page.locator('#contact-call-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Billing · Phone details');
    await expect(dialog.getByRole('link', { name: 'Call (770) 238-9815' })).toHaveAttribute(
      'href',
      'tel:+17702389815',
    );
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('the contact form checks, reviews and sends an inquiry', async ({ page }) => {
    await page.goto(site('/contact'));
    await page.getByRole('button', { name: 'Email us' }).click();
    const dialog = page.locator('#contact-email-dialog');
    await expect(dialog).toHaveAccessibleName('Contact form');
    await expect(dialog.getByLabel('Name')).toBeFocused();

    await dialog.getByRole('button', { name: 'Review inquiry' }).click();
    await expect(dialog.getByText('Enter your name.')).toBeVisible();
    await expect(dialog.getByText('Choose a topic.')).toBeVisible();
    await expect(dialog.getByText('Enter your message.')).toBeVisible();
    await expect(dialog.getByLabel('Name')).toBeFocused();

    await dialog.getByLabel('Name').fill('Alex Example');
    await dialog.getByLabel('Email', { exact: true }).fill('alex@example.com');
    await dialog.getByLabel('Topic').selectOption('pricing');
    await dialog.getByLabel('Message').fill('Which package fits three preparers?');
    await expect(dialog.getByText('35 / 2,000')).toBeVisible();
    await dialog.getByRole('button', { name: 'Review inquiry' }).click();

    await expect(dialog.getByRole('heading', { name: 'Check your inquiry.' })).toBeFocused();
    await expect(dialog).toContainText('Not included');
    await expect(dialog).toContainText('Packages & pricing');
    expect(await kept(page)).toEqual([]);
    await dialog.getByRole('button', { name: 'Send inquiry' }).click();

    await expect(dialog.getByRole('heading', { name: 'Inquiry sent.' })).toBeFocused();
    await expect(dialog).toContainText('The Firmivra team will reply to alex@example.com.');
    expect(await kept(page)).toEqual([
      {
        kind: 'CONTACT',
        name: 'Alex Example',
        email: 'alex@example.com',
        topic: 'pricing',
        message: 'Which package fits three preparers?',
      },
    ]);
    await dialog.getByRole('button', { name: 'Back to contact options' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Email us' })).toBeFocused();
  });

  test('a failed send keeps the details and says so', async ({ page }) => {
    await page.addInitScript(() =>
      sessionStorage.setItem('fv-mock-fail', 'publicInquiries.create'),
    );
    await page.goto(site('/contact'));
    await page.getByRole('button', { name: 'Email us' }).click();
    const dialog = page.locator('#contact-email-dialog');
    await dialog.getByLabel('Name').fill('Alex Example');
    await dialog.getByLabel('Email', { exact: true }).fill('alex@example.com');
    await dialog.getByLabel('Topic').selectOption('general');
    await dialog.getByLabel('Message').fill('Hello');
    await dialog.getByRole('button', { name: 'Review inquiry' }).click();
    await dialog.getByRole('button', { name: 'Send inquiry' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'Your inquiry could not be sent. Please try again.',
    );
    await dialog.getByRole('button', { name: 'Edit inquiry' }).click();
    await expect(dialog.getByLabel('Name')).toHaveValue('Alex Example');
  });

  test('Click to Chat answers a topic, and Request a Call sends a callback request', async ({
    page,
  }) => {
    await page.goto(site('/contact'));
    const chat = page.getByRole('button', { name: 'Click to Chat' });
    await chat.click();
    await expect(chat).toHaveAttribute('aria-expanded', 'true');
    const panel = page.getByRole('region', { name: 'Let’s explore your next question.' });
    await panel.getByRole('button', { name: 'Plans & pricing' }).click();
    const log = panel.getByRole('log', { name: 'Automated guide conversation' });
    await expect(log).toContainText('Where can I learn about plans and pricing?');
    await expect(log.getByRole('link', { name: 'Packages & Pricing' })).toHaveAttribute(
      'href',
      '/pricing',
    );
    await panel.getByRole('button', { name: 'View live-person option' }).click();
    await expect(panel.getByRole('status')).toContainText('call Firmivra customer service');

    await panel.getByRole('button', { name: 'Request a Call' }).click();
    const dialog = page.locator('#contact-callback-dialog');
    await expect(dialog.getByLabel('Name')).toBeFocused();
    await dialog.getByLabel('Name').fill('Casey Demo');
    await dialog.getByLabel('Phone').fill('12');
    await dialog.getByRole('button', { name: 'Review callback request' }).click();
    await expect(dialog.getByText(/^Enter the phone number with its area code/)).toBeVisible();
    await dialog.getByLabel('Phone').fill('555-010-0123');
    await dialog.getByLabel('Preferred time (optional)').selectOption('morning');
    await dialog.getByRole('button', { name: 'Review callback request' }).click();
    await dialog.getByRole('button', { name: 'Send callback request' }).click();
    await expect(dialog.getByRole('heading', { name: 'Callback request sent.' })).toBeVisible();
    await expect(dialog).toContainText('will call 555-010-0123 in the morning');
    expect(await kept(page)).toEqual([
      { kind: 'CALLBACK', name: 'Casey Demo', phone: '+15550100123', preferredTime: 'morning' },
    ]);
  });

  test('390 px: the page fits without sideways scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(site('/contact'));
    await expect(page.getByRole('button', { name: 'Email us' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('Super Admin: Leads & CRM > Website Inquiries', () => {
  test('lists new website inquiries, opens one and marks it handled', async ({ page }) => {
    await page.goto(admin('/crm?tab=inquiries'));
    const panel = page.getByTestId('crm-website-inquiries-panel');
    await expect(panel).toBeVisible({ timeout: 45_000 });
    const table = panel.getByRole('table', { name: 'Website inquiries' });
    await expect(table.getByRole('row', { name: /Riley Placeholder/ })).toContainText(
      'Packages & pricing',
    );
    await expect(table.getByRole('row', { name: /Taylor Example/ })).toHaveCount(0);

    await panel.getByLabel('Form').selectOption('CALLBACK');
    await expect(table.getByRole('row', { name: /Casey Demo/ })).toContainText('Asks for a call.');
    await panel.getByLabel('Form').selectOption('');

    await table.getByRole('button', { name: 'View Riley Placeholder’s contact inquiry' }).click();
    const modal = page.getByRole('dialog', { name: 'Contact inquiry' });
    await expect(modal).toContainText('Which package fits a firm with three preparers');
    await modal.getByRole('button', { name: 'Mark handled for Riley Placeholder' }).click();
    await expect(modal).toBeHidden();
    await expect(table.getByRole('row', { name: /Riley Placeholder/ })).toHaveCount(0);

    await panel.getByLabel('Status').selectOption('HANDLED');
    await expect(table.getByRole('row', { name: /Riley Placeholder/ })).toContainText('Handled');
    await expect(table.getByRole('row', { name: /Taylor Example/ })).toContainText(
      'Support: Account access',
    );
  });
});
