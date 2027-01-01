import { expect, test } from '@playwright/test';

// Templates Review 3 R3-R05 (mock mode, signed out): the portal's sign-up form asks whether the
// person wants the firm's announcements. It starts on, says what always arrives, and turning it
// off never stops the sign-up.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

for (const width of [1440, 375]) {
  test(`a person signs up without announcements (${width})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(portal('/lvp/sign-up'));
    const form = page.getByTestId('sign-up-form');
    const box = form.getByRole('checkbox', { name: 'Send me announcements' });
    await expect(box).toBeEnabled();
    await expect(box).toBeChecked();
    await expect(box).toHaveAccessibleDescription(
      /You can change this later in My Profile\. Notices about your account and services always reach you\./,
    );

    await form.getByLabel('Full Name *').fill('Jamie Example');
    await form.getByLabel('Email Address *').fill('jamie@example.test');
    await form.getByLabel('Phone Number *').fill('(404) 555-0123');
    await form.getByLabel('Create a Password *').fill('Sample-pass-2026');
    await form.getByLabel('Confirm Password *').fill('Sample-pass-2026');
    await form.getByRole('radio', { name: /Lawrenceville Office/ }).check();
    await form.getByRole('checkbox', { name: 'I agree to the' }).check();
    await box.uncheck();
    await expect(box).not.toBeChecked();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    await page.screenshot({
      path: testInfo.outputPath(`r05-sign-up-${width}.png`),
      fullPage: true,
    });
    await form.getByRole('button', { name: 'Create Account' }).click();
    await expect(page).toHaveURL(portal('/lvp/sign-up/verify-email'));
  });
}
