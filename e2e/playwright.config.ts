import { defineConfig, devices } from '@playwright/test';

// Evaluator E2E tests. They run against an already-started ShopLite server;
// Playwright never starts or resets the application itself.
// Browsers are not installed in Phase 1 (installation requires separate approval).
const baseURL = process.env.SHOPLITE_E2E_BASE_URL ?? 'http://127.0.0.1:3001';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: process.env.CI !== undefined,
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
