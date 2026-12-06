import { defineConfig } from '@playwright/test';

const liveBackendUrl = (
  process.env.TRUSTLENS_LIVE_BACKEND_URL ||
  process.env.BACKEND_URL ||
  'http://127.0.0.1:8000'
).replace(/\/+$/, '');

export default defineConfig({
  testDir: './e2e',
  testMatch: /live-integration\.spec\.ts$/,
  timeout: 90_000,
  expect: {
    timeout: 30_000,
  },
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: liveBackendUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // No webServer: connects directly to the live deployed or local FastAPI + SPA server.
  webServer: undefined,
});
