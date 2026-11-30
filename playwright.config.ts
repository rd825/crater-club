import os from 'node:os';
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  // Tests are independent (each drives its own page), so run them across all cores. The perf probe
  // is the exception: it measures REAL frame timing and must not share a CPU with the match specs,
  // so it lives in its own project that runs alone after the parallel suite (see projects below).
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // One worker per core on CI (the specs are CPU-bound browser sims); Playwright's default locally.
  workers: process.env.CI ? os.cpus().length : undefined,
  timeout: 300_000,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173',
  },
  projects: [
    // The parallel suite: every spec except the perf probe.
    // A failing spec keeps its trace and a screenshot (CI uploads test-results/ as an artifact).
    { name: 'e2e', testIgnore: /perf\.spec\.ts/, use: { ...devices['Desktop Chrome'], trace: 'retain-on-failure', screenshot: 'only-on-failure' } },
    // The perf probe runs after 'e2e' completes, so it has the machine to itself and its real
    // frame-timing measurement isn't skewed by neighbours competing for the CPU.
    { name: 'perf', testMatch: /perf\.spec\.ts/, dependencies: ['e2e'], use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    // build in "e2e" mode so main.tsx exposes the window.__crater hook the specs drive
    command: 'npm run build:e2e && npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
