import { expect, test, type Page } from '@playwright/test';
import {
  historyFixture,
  historyRuns,
  MANAGE_INTEGRATION_ID,
  manageTabsConnection,
  RETRY_RUN_ID,
  retryRunFixture,
  runFixture,
} from '../../src/mocks/integrations-manage-tabs';

// Integrations Review 3 (R11): a run with failed records says why they failed and offers Retry
// failed records, which sends only those again and shows the retry's own progress and result. A
// provider that cannot retry, a member who cannot manage and a disconnected integration get the
// reason instead. Mock mode; the firm API is answered with synthetic contract fixtures.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const url = `http://app.localhost:${port}/integrations/${MANAGE_INTEGRATION_ID}/sync-history`;
const partial = historyRuns().find((run) => run.status === 'PARTIAL')!;

interface Options {
  /** What the retry's run says each time it is read; the last one stays. */
  progress?: Parameters<typeof retryRunFixture>[0][];
  run?: object;
  connection?: object;
  refusal?: { code: string; message: string };
}

async function open(page: Page, options: Options = {}) {
  const retries: string[] = [];
  const progress = [...(options.progress ?? ['running', 'all'])] as const;
  let reads = 0;
  let lists = 0;
  await page.route(
    `**/api/v1/business/integrations/connections/${MANAGE_INTEGRATION_ID}**`,
    async (route) => {
      const request = route.request();
      const address = new URL(request.url());
      const tail = address.pathname.split(MANAGE_INTEGRATION_ID)[1] ?? '';
      if (request.method() === 'POST') {
        retries.push(tail);
        await new Promise((done) => setTimeout(done, 300));
        return options.refusal
          ? route.fulfill({ status: 409, json: { error: options.refusal } })
          : route.fulfill({ json: retryRunFixture('running') });
      }
      if (tail === `/history/${RETRY_RUN_ID}`) {
        const state = progress[Math.min(reads, progress.length - 1)]!;
        reads += 1;
        return route.fulfill({ json: retryRunFixture(state) });
      }
      if (tail === '/history') {
        lists += 1;
        return route.fulfill({ json: historyFixture(address.searchParams) });
      }
      if (tail.startsWith('/history/'))
        return route.fulfill({
          json: { ...runFixture(tail.split('/').pop() ?? ''), ...options.run },
        });
      return route.fulfill({ json: { ...manageTabsConnection(), ...options.connection } });
    },
  );
  await page.goto(url);
  const view = page.getByTestId('sync-history').getByRole('button', { name: 'View Expenses run' });
  await expect(view.first()).toBeVisible({ timeout: 60_000 });
  await view.first().click();
  const drawer = page.getByRole('dialog', { name: 'Expenses run' });
  const failed = drawer.getByTestId('failed-records');
  await expect(failed).toBeVisible();
  return {
    drawer,
    failed,
    retry: drawer.getByRole('button', { name: 'Retry failed records' }),
    retries,
    lists: () => lists,
  };
}

test('R11: Retry failed records sends only the failed ones and shows the result', async ({
  page,
}) => {
  const { drawer, failed, retry, retries, lists } = await open(page);
  await expect(failed.getByRole('listitem')).toHaveText([
    'The provider did not accept this record2',
    'The record no longer exists on the other side1',
  ]);
  await expect(failed).toContainText(
    'Sends only the 3 records that failed. Records that already synced are not sent again.',
  );
  await retry.click();
  const result = drawer.getByTestId('retry-result');
  await expect(result).toHaveText('Retrying the failed records of the earlier run…');
  const listed = lists();
  await expect(result).toHaveText('Retry finished: 3 records synced.', { timeout: 15_000 });
  await expect(failed).toHaveCount(0);
  expect(retries).toEqual([`/history/${partial.id}/retry`]);
  // The list behind the drawer follows.
  await expect.poll(lists).toBeGreaterThan(listed);
});

test('R11: what fails again is said, and is retried from the retry itself', async ({ page }) => {
  const { drawer, retry, retries } = await open(page, { progress: ['some'] });
  await retry.click();
  await expect(drawer.getByTestId('retry-result')).toHaveText(
    'Retry finished: 2 of 3 records synced, 1 failed again.',
  );
  await expect(drawer.getByTestId('failed-records')).toContainText(
    'Sends only the 1 record that failed.',
  );
  await retry.click();
  await expect
    .poll(() => retries)
    .toEqual([`/history/${partial.id}/retry`, `/history/${RETRY_RUN_ID}/retry`]);
});

test('R11: a retry the provider refuses says the records are still waiting', async ({ page }) => {
  const { drawer, retry } = await open(page, { progress: ['refused'] });
  await retry.click();
  await expect(drawer.getByTestId('retry-result')).toContainText(
    'The failed records are still waiting: retry them from the earlier run.',
  );
  await expect(drawer).toContainText('The provider is limiting requests');
});

test('R11: a double click sends one retry, and a refusal is said in plain words', async ({
  page,
}) => {
  const { drawer, retry, retries } = await open(page, {
    refusal: { code: 'NOTHING_TO_RETRY', message: 'No failed record of this run is left to retry' },
  });
  await retry.dblclick();
  await expect(drawer.getByRole('alert')).toHaveText(
    'This run has no failed records left to retry.',
  );
  expect(retries).toHaveLength(1);
});

for (const [state, text] of [
  ['NOT_SUPPORTED', "QuickBooks Online can't retry failed records on their own yet."],
  ['NOT_LISTED', 'This run kept no list of its failed records'],
  ['DONE', 'Every failed record of this run was retried or has synced since.'],
  ['RECONNECTED', 'The integration was reconnected after this run'],
] as const)
  test(`R11: ${state} says why there is no retry`, async ({ page }) => {
    const { failed, retry } = await open(page, { run: { retry: { state, records: 0 } } });
    await expect(failed).toContainText(text);
    await expect(retry).toHaveCount(0);
  });

test('R11: who cannot manage sees the reasons, not the button; a disconnected one is reconnected first', async ({
  page,
}) => {
  const viewer = await open(page, { connection: { canManage: false } });
  await expect(viewer.failed).toContainText(
    'Only someone who can manage integrations can retry them.',
  );
  await expect(viewer.retry).toHaveCount(0);

  await page.unrouteAll();
  const off = await open(page, { connection: { status: 'DISCONNECTED' } });
  await expect(off.retry).toBeDisabled();
  await expect(off.failed).toContainText(
    'Reconnect first: a disconnected integration cannot sync.',
  );
});

test('R11: at 390 px the reasons and the button fit the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { drawer, failed, retry } = await open(page, { progress: ['some'] });
  await retry.scrollIntoViewIfNeeded();
  for (const part of [drawer, failed, retry]) {
    const box = await part.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await retry.click();
  await expect(drawer.getByTestId('retry-result')).toBeInViewport();
});
