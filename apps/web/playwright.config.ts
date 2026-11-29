import { defineConfig, devices } from '@playwright/test';
import { E2E_API_LOG, E2E_API_PORT, E2E_WEB_PORT } from './e2e/env';

// Runs against its own API and Vite servers (ports 3100/5180) and its own database, lms_e2e,
// which `npm run e2e:server` migrates and seeds on every run (never wiped: tests use unique
// names) — the dev servers and lms_dev are never touched. Needs MySQL running
// (`npm run db:up`) and Playwright browsers installed.
export default defineConfig({
  testDir: './e2e',
  // Tests share one database and build on each other's data (one admin, one course per test).
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  timeout: 90_000,
  // Dev servers: Vite compiles each route on first visit.
  expect: { timeout: 15_000 },
  use: {
    baseURL: `http://localhost:${E2E_WEB_PORT}`,
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'npm run e2e:server -w @avp/api',
      cwd: '../..',
      url: `http://localhost:${E2E_API_PORT}/api/v1/health/ready`,
      reuseExistingServer: false,
      timeout: 180_000,
      // Shown in the test output, so a failed start says why (Playwright ignores stdout).
      stdout: 'pipe',
      stderr: 'pipe',
      env: {
        NODE_ENV: 'development',
        PORT: String(E2E_API_PORT),
        APP_URL: `http://localhost:${E2E_WEB_PORT}`,
        // IPv4: Docker's MySQL is not on ::1, where localhost may reach another MySQL (XAMPP).
        DATABASE_URL: 'mysql://lms:lms_dev_only@127.0.0.1:3306/lms_e2e',
        EMAIL_PROVIDER: 'console',
        VIDEO_PROVIDER: 'mock',
        PAYMENT_GATEWAY: 'mock',
        STORAGE_DRIVER: 'local',
        STORAGE_LOCAL_DIR: './storage-e2e',
        RATE_LIMIT_ENABLED: 'false',
        LOG_LEVEL: 'info',
        E2E_LOG_FILE: E2E_API_LOG,
      },
    },
    {
      command: `npm run dev -w @avp/web -- --port ${E2E_WEB_PORT}`,
      cwd: '../..',
      url: `http://localhost:${E2E_WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { VITE_API_PROXY_TARGET: `http://localhost:${E2E_API_PORT}` },
    },
  ],
});
