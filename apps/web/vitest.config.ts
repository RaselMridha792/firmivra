import { defineConfig } from 'vitest/config';

// Unit tests for server-side helpers (src/**/*.test.ts). The browser tests are Playwright's
// (e2e/, their own configs). A CI shard can get none of these files, hence passWithNoTests.
// A test that imports a whole mock can take over 5 s to load on a busy runner, hence testTimeout.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: true,
    testTimeout: 30_000,
  },
});
