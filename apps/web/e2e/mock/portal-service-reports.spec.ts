import { expect, test } from '@playwright/test';

// My Services: the reports the firm delivered for a service are on its card, each with its
// download; a report still in work at the firm is not. Mock mode, as the mock client.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

for (const width of [1440, 390]) {
  test(`a delivered report is on the service's card, with its file (${width} px)`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(portal('/lvp/services'));
    await page.getByRole('tab', { name: /^Recurring/ }).click({ timeout: 60_000 });
    const card = page.getByTestId('service-card').filter({ hasText: 'Bookkeeping (Growth)' });
    const reports = card.getByTestId('service-reports');
    await expect(reports.getByRole('listitem')).toHaveCount(1);
    await expect(reports).toContainText('September close');
    await expect(reports).toContainText('September 2026 · Delivered Oct 7, 2026');
    await expect(card).not.toContainText('Bank reconciliation');

    await reports.getByText('View figures').click();
    await expect(reports).toContainText('$48,250.00');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await reports.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath(`service-reports-${width}.png`) });

    // The mock's link is a data: URL, which a browser never opens in the page: the file's link came.
    const download = reports.getByRole('button', { name: 'Download September close' });
    await download.click();
    await expect(download).toBeEnabled();
    await expect(reports.getByRole('alert')).toHaveCount(0);
  });
}
