import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  fullyParallel: true,
  workers: 6,
  timeout: 20_000,
  expect: { timeout: 4_000 },
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4273/',
    viewport: { width: 1440, height: 900 },
    // Service workers get their own spec; elsewhere they would only blur what is being tested.
    serviceWorkers: 'block',
    actionTimeout: 6_000,
    screenshot: 'only-on-failure',
  },
  projects: [
    // Set PW_CHANNEL=chrome to use an installed browser instead of Playwright's own.
    { name: 'chromium', use: { channel: process.env.PW_CHANNEL } },
    // Slower to start and to draw, above all when everything runs at once.
    { name: 'firefox', use: { browserName: 'firefox' }, timeout: 45_000 },
    { name: 'webkit', use: { browserName: 'webkit' }, timeout: 45_000 },
  ],
  webServer: { command: 'node tests/e2e/servers.mjs', url: 'http://127.0.0.1:4275/__ready', reuseExistingServer: false, timeout: 60_000 },
});
