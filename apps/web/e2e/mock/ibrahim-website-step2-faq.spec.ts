import { expect, test } from '@playwright/test';

// FIR-70 H11: the FAQ page.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const site = (path = '/') => `http://localhost:${port}${path}`;

test.describe('Website H11: FAQ', () => {
  test('opens from the header and a card opens its answer', async ({ page }) => {
    const count = page.locator('#faq-results-count');
    await page.goto(site('/'));
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'FAQ' })
      .click();
    await expect(page).toHaveURL(/\/faq$/);
    await expect(page).toHaveTitle('FAQ | Firmivra');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('FAQ');
    await expect(count).toHaveText('12 questions');

    const answer = page.getByText('not a consumer tax-preparation service.');
    await expect(answer).toBeHidden();
    await page.getByText('Who is Firmivra designed for?').click();
    await expect(answer).toBeVisible();
  });

  test('the topic filter and search narrow the cards, and Reset filters brings them back', async ({
    page,
  }) => {
    const count = page.locator('#faq-results-count');
    await page.goto(site('/faq'));
    const topics = page.getByRole('group', { name: 'Filter questions by topic' });
    await topics.getByRole('button', { name: 'Billing & pricing' }).click();
    await expect(topics.getByRole('button', { name: 'Billing & pricing' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(count).toHaveText('2 questions');

    await page.getByLabel('Find an answer').fill('zebra');
    await expect(count).toHaveText('0 questions');
    await expect(page.getByRole('heading', { name: 'No matching questions.' })).toBeVisible();

    await page.getByRole('button', { name: 'Reset filters' }).first().click();
    await expect(page.getByLabel('Find an answer')).toHaveValue('');
    await expect(count).toHaveText('12 questions');

    await page.getByLabel('Find an answer').fill('invoic');
    await expect(count).toHaveText('1 question');
    await expect(page.getByText('What about invoicing, reporting and payroll work?')).toBeVisible();
  });

  test('answer links go to About and Pricing', async ({ page }) => {
    await page.goto(site('/faq'));
    await page.getByText('Where can I find plans and pricing?').click();
    await page.getByRole('link', { name: 'View the packages' }).click();
    await expect(page).toHaveURL(/\/pricing$/);
    await page.goto(site('/faq'));
    await page.getByText('What is Firmivra?').click();
    await page.getByRole('link', { name: 'Explore the purpose behind Firmivra' }).click();
    await expect(page).toHaveURL(/\/about$/);
  });

  test('at 390 px nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(site('/faq'));
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
