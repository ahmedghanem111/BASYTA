import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  use: {
    baseURL: 'http://localhost:5180',
  },
  webServer: {
    command: 'pnpm dev',
    port: 5180,
    reuseExistingServer: !process.env.CI,
  },
});
