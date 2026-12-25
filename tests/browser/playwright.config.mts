import { defineConfig } from '@playwright/test'

export default defineConfig({
  testMatch: '*.spec.ts',
  globalSetup: './server.mts',
  fullyParallel: true,
  // On a busy machine the browser can stand still for many seconds, also while a test cleans up.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    // Both are set by server.mts, which starts the pages and the browser.
    baseURL: process.env.DOCKISTA_TEST_URL,
    connectOptions: { wsEndpoint: process.env.DOCKISTA_TEST_BROWSER ?? '' },
    viewport: { width: 1200, height: 800 },
    // Without the screenshots. All windows share one browser, and recording each of them makes the
    // tests several times slower, up to the time limit on a busy machine.
    trace: { mode: 'retain-on-failure', screenshots: false },
  },
})
