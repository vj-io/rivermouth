import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * Runs against a production build: `npm run build && npm run test:e2e`.
 * The server gets its own seeded database folder and no keys, and the browser is kept off the network.
 */
const port = Number(process.env.E2E_PORT ?? 3104), baseURL = `http://localhost:${port}`;
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: `.data/e2e-results-${port}`,
  workers: 2,
  timeout: 45_000,
  reporter: [['list']],
  use: { baseURL, viewport: { width: 1440, height: 900 }, trace: 'retain-on-failure' },
  projects: [
    { name: 'setup', testMatch: /sign-in\.setup\.ts/ },
    { name: 'pages', testMatch: /\.spec\.ts/, dependencies: ['setup'] },
  ],
  webServer: {
    // The standalone server with its files beside it, as the Dockerfile lays them out.
    command: 'node tests/e2e/seed.ts && cp -R .next/static .next/standalone/.next/ && cp -R public .next/standalone/ && node .next/standalone/server.js',
    url: `${baseURL}/about`,
    timeout: 120_000,
    env: {
      PORT: String(port), HOSTNAME: 'localhost',
      PGLITE_DIR: join(import.meta.dirname, '.data', 'e2e'), PUBLIC_BASE_URL: baseURL, RUN_SCHEDULER: 'false', DEMO_CONTROLS: 'true',
      GUARDIAN_PASSCODE: 'e2e-passcode-not-a-secret', GUARDIAN_NAME: 'Test Guardian',
      // Empty, so that nothing in a local .env can reach a real service or database.
      DATABASE_URL: '', ANTHROPIC_API_KEY: '', AGENTBOXD_API_KEY: '', USGS_API_KEY: '', CRON_SECRET: '',
    },
  },
});
