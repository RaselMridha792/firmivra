import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import { config } from 'dotenv';

config({ path: '../../.env', quiet: true });

// One port above WEB_PORT, so it never meets a running `pnpm dev`.
const mockPort = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const httpsMockEnabled = process.env['MOCK_HTTPS'] === '1';
// MOCK_SERVER=start (CI): build the app once as a development build (NEXT_MOCK_BUILD=1, see
// next.config.ts) and serve it with `next start`, instead of `next dev`, which compiles each route
// on its first visit. Unset: `next dev`, as always.
const builtServer = process.env['MOCK_SERVER'] === 'start';

const httpMockServer = {
  command: builtServer
    ? 'pnpm --filter @firmivra/web build && pnpm --filter @firmivra/web start'
    : 'pnpm --filter @firmivra/web dev',
  url: `http://localhost:${mockPort}/healthz`,
  cwd: '../..',
  reuseExistingServer: false,
  // The build comes first in start mode.
  timeout: builtServer ? 900_000 : 180_000,
  env: {
    WEB_PORT: mockPort,
    NEXT_DIST_DIR: builtServer ? '.next/mock-build' : '.next/mock',
    ...(builtServer ? { NEXT_MOCK_BUILD: '1' } : {}),
    NEXT_PUBLIC_API_MOCK: 'all',
    NEXT_PUBLIC_API_MOCK_ROLE: 'OWNER',
    // Appointments D3 and Q45 intake: the test site may frame public booking and intake pages.
    EMBED_ALLOWED_ORIGINS: 'https://site.example.test',
  },
};

const httpsMockServer = {
  command: 'pnpm --filter @firmivra/web dev --experimental-https',
  url: `https://localhost:${Number(mockPort) + 1}/healthz`,
  reuseExistingServer: false,
  timeout: 180_000,
  ignoreHTTPSErrors: true,
  cwd: '../..',
  env: {
    WEB_PORT: String(Number(mockPort) + 1),
    NEXT_DIST_DIR: '.next/mock-https',
    NEXT_PUBLIC_API_MOCK: 'all',
    NEXT_PUBLIC_API_MOCK_ROLE: 'OWNER',
    NEXT_PUBLIC_API_MOCK_CLIENT: 'SIGNED_OUT',
    EMBED_ALLOWED_ORIGINS: `https://site.example.test,https://portal.localhost:${Number(mockPort) + 1}`,
  },
};

const chromium = { name: 'chromium', use: { ...devices['Desktop Chrome'] } };

// Start mode runs two workers on CI. The specs that start a mock server of their own (`spawn(`)
// put it on the same ports (WEB_PORT + 2 and up), so two of them must never run at once: they
// get their own project, one at a time.
const testDir = fileURLToPath(new URL('./e2e/mock/', import.meta.url));
const ownServerSpecs = readdirSync(testDir).filter(
  (file) => file.endsWith('.spec.ts') && readFileSync(testDir + file, 'utf8').includes('spawn('),
);
const ownServer = new RegExp(
  `[\\\\/](${ownServerSpecs.map((file) => file.replaceAll('.', '\\.')).join('|')})$`,
);

/**
 * Screens in mock mode (NEXT_PUBLIC_API_MOCK=all): no API, no database, no sign-in. Starts the
 * HTTP mock server at WEB_PORT + 1. Set MOCK_HTTPS=1 to also start the HTTPS server at +2 for
 * public embed browser specs; both use isolated .next directories.
 */
export default defineConfig({
  testDir: 'e2e/mock',
  fullyParallel: false,
  retries: process.env['CI'] ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
  projects: builtServer
    ? [
        { ...chromium, testIgnore: ownServer },
        { ...chromium, name: 'chromium-own-server', testMatch: ownServer, workers: 1 },
      ]
    : [chromium],
  webServer: httpsMockEnabled ? [httpMockServer, httpsMockServer] : httpMockServer,
});
