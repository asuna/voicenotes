import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './src',
  globalSetup: './playwright.global-setup.ts',
  globalTeardown: './playwright.global-teardown.ts',
  timeout: 60_000,
  globalTimeout: 900_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.VN_E2E_WEB_URL ?? 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
  },
});
