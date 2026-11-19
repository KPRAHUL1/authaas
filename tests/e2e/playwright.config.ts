import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests against a running local stack (`pnpm dev` or `docker compose up`).
 * Uses the installed Chrome and a CDP virtual authenticator, so no physical passkey is needed.
 */
export default defineConfig({
  testDir: '.',
  globalSetup: './global-setup.ts',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: {
    channel: process.env.E2E_BROWSER_CHANNEL ?? 'chrome',
    headless: true,
    baseURL: process.env.SAMPLE_APP_ORIGIN ?? 'http://localhost:3002',
    trace: 'retain-on-failure',
  },
});
