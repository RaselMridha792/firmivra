import { expect, test } from '@playwright/test';

// Templates Review 3 M17 (mock mode, an Owner): a scheduled report's email takes the firm's own
// message, from an Email template or typed. Nothing is made up for a client, an unfilled field
// holds the save, and an emptied message goes back to the standard email. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

for (const width of [1440, 375]) {
  test(`Edit Schedule takes a template's words for the email (${width})`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(base);
    const list = page.getByTestId('scheduled');
    const edit = () => list.getByRole('button', { name: 'Edit Weekly Revenue Report' }).click();
    await edit();
    const dialog = page.getByRole('dialog', { name: 'Edit Schedule' });
    const box = dialog.getByLabel('Email message (optional)');
    await expect(box).toHaveValue('');
    await expect(dialog.getByTestId('schedule-message')).toContainText(
      'Leave it empty for the standard email.',
    );

    await dialog.getByRole('button', { name: 'Use a Template' }).click();
    await page.getByRole('button', { name: 'Use Referral Thank You' }).click();
    const review = page.getByTestId('template-review');
    await expect(review.getByTestId('review-recipient')).toHaveText(
      'The people this schedule is sent to',
    );
    await expect(review.getByTestId('review-channel')).toHaveText(
      'Email, above the link to the report',
    );
    // No sample client slips into a real email.
    await expect(review.getByLabel('Words to use')).not.toHaveValue(/Jamie/);
    await expect(review.getByRole('alert')).toContainText('Not filled: [Client First Name]');
    await page.getByRole('button', { name: 'Use these words' }).click();
    await expect(box).toHaveValue(/Thank you for referring a friend\./);

    const save = dialog.getByRole('button', { name: 'Save Changes' });
    const open = dialog.getByTestId('schedule-message-unfilled');
    // The template greets a client, and there is none here: it holds the save until replaced.
    await expect(box).toHaveValue(/^Hi \[Client First Name\],/);
    await expect(open).toContainText('[Client First Name]');
    await expect(save).toBeDisabled();
    await box.fill('Please read this before the Monday meeting.');
    await expect(open).toBeHidden();
    await box.scrollIntoViewIfNeeded();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    await page.screenshot({ path: testInfo.outputPath(`m17-${width}.png`) });
    await save.click();
    await expect(page.getByText('Schedule updated.')).toBeVisible();

    await edit();
    await expect(box).toHaveValue('Please read this before the Monday meeting.');
    await box.fill('');
    await save.click();
    await expect(dialog).toBeHidden();
    await edit();
    await expect(box).toHaveValue('');
  });
}
