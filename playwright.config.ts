import { defineConfig } from '@playwright/test';
import { e2eDatabase } from './scripts/e2e-db.mjs';

// Fixture scripts the specs spawn (tests/fixtures) write to the same database as the stack.
if (!process.env.WEB_URL) process.env.DATABASE_URL = e2eDatabase().url;
const baseURL = process.env.WEB_URL || 'http://127.0.0.1:4321';
export default defineConfig({
  testDir: 'tests/browser',
  // Ends fixture runs left non-terminal in the dev database (#79).
  globalTeardown: './tests/browser/teardown.ts',
  fullyParallel: false,
  // The specs share one database, account and kill switch, so files cannot run side by side (#227).
  workers: 1,
  // Its own API, web and database (`<db>_e2e`), so fixtures stay out of the app's data (#189).
  // WEB_URL points the suite at another running stack instead.
  webServer: process.env.WEB_URL
    ? undefined
    : {
        command: 'node scripts/e2e-stack.mjs',
        url: 'http://127.0.0.1:4321/api/v1/health',
        reuseExistingServer: true,
        timeout: 180000,
      },
  use: {
    baseURL,
    // page.request sends no Origin, and the API refuses a cookie write without one (#135).
    // Chromium refuses a Sec-Fetch-Site override, so Origin it is.
    extraHTTPHeaders: { origin: baseURL },
    viewport: { width: 1440, height: 1080 },
    trace: 'retain-on-failure',
  },
  // auth.spec.ts replaces the account, so it runs alone after every other spec (#135).
  projects: [
    { name: 'app', testIgnore: /auth\.spec\.ts/ },
    { name: 'auth', testMatch: /auth\.spec\.ts/, dependencies: ['app'] },
  ],
  reporter: 'list',
  timeout: 30000,
});
