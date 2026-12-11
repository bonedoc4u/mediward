import { defineConfig, devices } from '@playwright/test';

// Two ways to run (see e2e/README.md):
//  • against a URL you give in PLAYWRIGHT_BASE_URL (e.g. a staging preview), or
//  • with no URL: Playwright serves the already-built app (`vite build --mode e2e`)
//    itself with `vite preview --mode e2e`, which forwards database calls to a
//    throwaway local Supabase. This is what the E2E workflow does on every PR.
const externalUrl = process.env.PLAYWRIGHT_BASE_URL;
const port = Number(process.env.E2E_PORT ?? 4173);

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: process.env.CI ? 2 : 0,  // retry twice in CI to handle flakiness
  workers: 1,                         // sequential — tests share one database
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',

  use: {
    baseURL:       externalUrl ?? `http://localhost:${port}`,
    headless:      true,
    screenshot:    'only-on-failure',
    video:         'retain-on-failure',
    // Off in CI: a trace records typed text, which includes the test password.
    trace:         process.env.CI ? 'off' : 'retain-on-failure',
    actionTimeout: 10_000,
  },

  projects: [
    {
      // Safari's engine at iPhone size — how most doctors see the app on rounds.
      name: 'iphone-webkit',
      use:  { ...devices['iPhone 14'] },
    },
    {
      name: 'chromium',
      use:  { ...devices['Desktop Chrome'] },
    },
  ],

  webServer: externalUrl ? undefined : {
    command: `pnpm exec vite preview --mode e2e --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
