import { expect, type Page, test } from '@playwright/test';

// FIR-70 H07: the website's Schedule Demo dialog (2 steps), sent through POST /public/demo-requests.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;
const KEPT = 'fv-mock-demo-requests';

const keptRequests = (page: Page) =>
  page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? '[]') as unknown[], KEPT);

const openFromHeader = async (page: Page) => {
  await page.goto(site('/'));
  const opener = page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Schedule Demo' });
  await opener.click();
  // The dialog is named by its step's heading, so it is found by its id.
  const dialog = page.locator('#schedule-demo-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName('Request a demo');
  return { opener, dialog };
};

test.describe('Website H07: Schedule Demo', () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  test('step 1 asks for the required fields before review', async ({ page }) => {
    const { dialog } = await openFromHeader(page);
    await expect(dialog.getByLabel('Preferred time of day')).toBeFocused();
    await expect(dialog.getByLabel('Time zone')).toHaveValue('UTC');
    await dialog.getByRole('button', { name: 'Review request' }).click();
    await expect(dialog.getByText('Choose a preferred time of day.')).toBeVisible();
    await expect(dialog.getByText('Enter your name.')).toBeVisible();
    await expect(dialog.getByText('Enter a valid email address.')).toBeVisible();
    await expect(dialog.getByLabel('Preferred time of day')).toBeFocused();
    expect(await keptRequests(page)).toEqual([]);
  });

  test('review, change preference, send: the request is kept and the status says sent', async ({
    page,
  }) => {
    const { dialog } = await openFromHeader(page);
    await dialog.getByLabel('Preferred time of day').selectOption('MORNING');
    await dialog.getByLabel('Time zone').selectOption('America/New_York');
    await dialog.getByLabel('Name').fill('Alex Example');
    await dialog.getByLabel('Email').fill('alex@example.com');
    await dialog.getByRole('button', { name: 'Review request' }).click();

    await expect(dialog.getByRole('heading', { name: 'Check your request.' })).toBeFocused();
    await expect(page.locator('#schedule-demo-selection')).toHaveText(
      'Morning · Eastern Time — America/New_York',
    );
    await expect(dialog.getByText('Not given')).toBeVisible();

    await dialog.getByRole('button', { name: 'Change preference' }).click();
    await expect(dialog.getByLabel('Name')).toHaveValue('Alex Example');
    await dialog.getByLabel('Preferred time of day').selectOption('EVENING');
    await dialog.getByLabel('Phone (optional)').fill('(555) 010-0199');
    await dialog.getByRole('button', { name: 'Review request' }).click();
    await expect(page.locator('#schedule-demo-selection')).toHaveText(
      'Evening · Eastern Time — America/New_York',
    );

    await dialog.getByRole('button', { name: 'Send request' }).click();
    await expect(dialog.getByRole('heading', { name: 'Request sent.' })).toBeFocused();
    await expect(
      dialog.getByText('The team will email alex@example.com with available demo times.'),
    ).toBeVisible();
    expect(await keptRequests(page)).toEqual([
      {
        timeOfDay: 'EVENING',
        timeZone: 'America/New_York',
        name: 'Alex Example',
        email: 'alex@example.com',
        phone: '+15550100199',
      },
    ]);

    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toBeHidden();
  });

  test('a failed send keeps the details and says so', async ({ page }) => {
    await page.addInitScript(() =>
      sessionStorage.setItem('fv-mock-fail', 'publicDemoRequests.create'),
    );
    const { dialog } = await openFromHeader(page);
    await dialog.getByLabel('Preferred time of day').selectOption('AFTERNOON');
    await dialog.getByLabel('Name').fill('Alex Example');
    await dialog.getByLabel('Email').fill('alex@example.com');
    await dialog.getByRole('button', { name: 'Review request' }).click();
    await dialog.getByRole('button', { name: 'Send request' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'Your request could not be sent. Please try again.',
    );
    await expect(dialog.getByRole('button', { name: 'Send request' })).toBeEnabled();
  });

  test('Escape and the close button close it, focus returns, and the details are cleared', async ({
    page,
  }) => {
    const { opener, dialog } = await openFromHeader(page);
    await dialog.getByLabel('Name').fill('Alex Example');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();

    await opener.click();
    await expect(dialog.getByLabel('Name')).toHaveValue('');
    await dialog.getByRole('button', { name: 'Close demo request form' }).click();
    await expect(dialog).toBeHidden();
  });

  test('opens from the footer, the homepage, Pricing and About', async ({ page }) => {
    const dialog = page.locator('#schedule-demo-dialog');
    const openAndClose = async (button: ReturnType<Page['getByRole']>) => {
      await button.click();
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    };

    await page.goto(site('/'));
    await openAndClose(
      page.getByRole('navigation', { name: 'Your next step' }).getByRole('button', {
        name: 'Schedule Demo',
      }),
    );
    await expect(
      page.getByRole('main').getByRole('button', { name: 'Schedule a Demo' }),
    ).toHaveCount(3);
    await openAndClose(
      page.getByRole('main').getByRole('button', { name: 'Schedule a Demo' }).last(),
    );

    await page.goto(site('/pricing'));
    await openAndClose(page.getByRole('button', { name: 'Book a Demo' }));
    await openAndClose(
      page.getByRole('button', { name: 'Schedule Demo for SoloFirm', exact: true }),
    );

    await page.goto(site('/about'));
    await openAndClose(page.getByRole('main').getByRole('button', { name: 'Schedule a Demo' }));
  });
});

test.describe('Website H07: Schedule Demo at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('opens from the menu and fits without sideways scroll', async ({ page }) => {
    await page.goto(site('/'));
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('button', { name: 'Schedule Demo' })
      .click();
    const dialog = page.locator('#schedule-demo-dialog');
    await expect(dialog).toBeVisible();
    const fits = await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth);
    expect(fits).toBe(true);
    await expect(dialog.getByRole('button', { name: 'Review request' })).toBeVisible();
  });
});
