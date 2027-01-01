import type { Page } from '@playwright/test';

/**
 * Uses the reviewed words. They cannot be used while a [Field] is left in them, so any the record
 * has no value for is filled by hand first, as staff do.
 */
export async function takeWords(page: Page) {
  const box = page.getByTestId('template-review').getByLabel('Words to use');
  const words = await box.inputValue();
  if (/\[[^\]]+\]/.test(words)) await box.fill(words.replace(/\[[^\]]+\]/g, 'Fake value'));
  await page.getByRole('button', { name: 'Use these words' }).click();
}
