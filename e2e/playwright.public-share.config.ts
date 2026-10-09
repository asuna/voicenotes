import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// Public reading UI needs no authenticated API or database; requests are mocked in the spec.
export default defineConfig({
  testDir: './src',
  testMatch: 'public-share.spec.ts',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:4175', trace: 'retain-on-failure' },
  webServer: {
    command: 'node node_modules/next/dist/bin/next dev -p 4175',
    cwd: fileURLToPath(new URL('../apps/web', import.meta.url)),
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    url: 'http://127.0.0.1:4175/share/ui-check',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
