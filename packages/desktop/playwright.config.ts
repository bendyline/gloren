import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  // Each file starts a browser and a profile of its own, so files can run side by side.
  workers: process.env.CI ? 1 : 3,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'list',
  timeout: 60_000,
});
