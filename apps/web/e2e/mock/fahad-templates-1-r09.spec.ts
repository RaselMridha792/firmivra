import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';

// R3-R09: permissions and private data. An Owner is offered the sensitive merge fields (Balance
// Due, Payment Link, Payment Status, Filing Status); a Staff member is not, and may not add one by
// typing it: the save is refused and says why. Mock API (as Owner, and a second mock server as
// Staff), synthetic data only.
const port = Number(process.env['WEB_PORT'] ?? '3000') + 1;
const staffPort = port + 7;
const newEmail = (p: number) => `http://app.localhost:${p}/templates/new?kind=EMAIL`;
const nextBin = createRequire(import.meta.url).resolve('next/dist/bin/next');
test.use({ viewport: { width: 1440, height: 1000 } });

async function startStaffServer(): Promise<ChildProcess> {
  const server = spawn(process.execPath, [nextBin, 'dev', '--port', String(staffPort)], {
    cwd: process.cwd(),
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      WEB_PORT: String(staffPort),
      NEXT_DIST_DIR: '.next/mock-templates-staff',
      NEXT_PUBLIC_API_MOCK: 'all',
      NEXT_PUBLIC_API_MOCK_ROLE: 'STAFF',
    },
  });
  for (let attempt = 0; attempt < 180; attempt += 1) {
    const healthy = await fetch(`http://localhost:${staffPort}/healthz`).then(
      (response) => response.ok,
      () => false,
    );
    if (healthy) return server;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('Mock web server (Staff) did not start');
}

function stopServer(server: ChildProcess | undefined) {
  if (!server?.pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/pid', String(server.pid), '/t', '/f'], { stdio: 'ignore' });
    } else {
      process.kill(-server.pid);
    }
  } catch {
    // The process tree already stopped.
  }
}

test('R3-R09: an Owner is offered the sensitive fields', async ({ page }) => {
  await page.goto(newEmail(port));
  await expect(page.getByTestId('editor-title')).toHaveText('Create Email Template');
  await expect(page.getByRole('button', { name: 'Insert [Balance Due]' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Insert [Client First Name]' })).toBeVisible();
});

test.describe('as Staff', () => {
  test.describe.configure({ timeout: 300_000 });
  let staff: ChildProcess | undefined;
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    staff = await startStaffServer();
  });
  test.afterAll(() => stopServer(staff));

  test('R3-R09: Staff are not offered a sensitive field, and a typed one is refused', async ({
    page,
  }) => {
    await page.goto(newEmail(staffPort));
    await expect(page.getByTestId('editor-title')).toHaveText('Create Email Template');
    await expect(page.getByRole('button', { name: 'Insert [Client First Name]' })).toBeVisible();
    for (const field of ['Balance Due', 'Payment Link', 'Payment Status', 'Filing Status']) {
      await expect(page.getByRole('button', { name: `Insert [${field}]` })).toHaveCount(0);
    }

    await page.getByLabel('Template Name *').fill('Balance reminder (test)');
    await page.getByLabel('Subject Line').fill('Your balance: [Balance Due]');
    await page.getByRole('textbox', { name: 'Email Content' }).click();
    await page.keyboard.type('Hello, a reminder from your firm.');
    await page.getByTestId('save-template').click();
    await expect(
      page.getByText(
        'Only an Owner or Admin can add Balance Due, Payment Link, Payment Status or Filing Status to a template.',
        { exact: false },
      ),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/templates\/new/);

    // Without it, the draft is saved.
    await page.getByLabel('Subject Line').fill('A reminder, [Client First Name]');
    await page.getByTestId('save-template').click();
    await expect(page).toHaveURL(/\/templates\/[0-9a-f-]{36}\/edit$/);
  });
});
