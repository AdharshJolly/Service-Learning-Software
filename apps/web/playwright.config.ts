import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * Browser-level E2E / security tests for the two-origin deployment:
 *   Browser -> https://app.service-learning.test (Next.js) -> https://api.service-learning.test (Hono) -> PostgreSQL
 * Prerequisites (see docs/local-https.md, docs/testing.md): Postgres running, Caddy running with
 * infra/caddy/Caddyfile. Playwright starts the API (against the isolated *_test database) and Next.js.
 */
const APP_URL = 'https://app.service-learning.test';
const API_URL = 'https://api.service-learning.test';
const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/service_learning_test';

if (!new URL(TEST_DATABASE_URL).pathname.endsWith('_test')) {
  throw new Error('TEST_DATABASE_URL must point at a database whose name ends in "_test".');
}

// Dev-machine trust: if the Caddy local CA is not installed in your OS/browser trust store yet,
// set E2E_IGNORE_HTTPS_ERRORS=1. Cookies stay Secure and every origin check stays on; only
// certificate-chain validation is skipped. CI/trusted machines should leave it unset.
const ignoreHTTPSErrors = process.env.E2E_IGNORE_HTTPS_ERRORS === '1';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: APP_URL,
    ignoreHTTPSErrors,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      // Resolve the .test hosts to loopback without needing a hosts-file entry (Chromium only).
      args: ['--host-resolver-rules=MAP app.service-learning.test 127.0.0.1,MAP api.service-learning.test 127.0.0.1,MAP evil.service-learning.test 127.0.0.1'],
    },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      // Never reuse a running API: it might be pointed at the development database.
      command: 'bun run test:db:prepare && bun run src/index.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:3001/health',
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NODE_ENV: 'test',
        PORT: '3001',
        DATABASE_URL: TEST_DATABASE_URL,
        TEST_DATABASE_URL,
        FRONTEND_URL: APP_URL,
        CORS_ORIGINS: '',
        SESSION_SECRET: process.env.E2E_SESSION_SECRET ?? randomBytes(32).toString('hex'),
        EVIDENCE_STORAGE_DIR: join(tmpdir(), 'sl-evidence-e2e'),
        REPORT_STORAGE_DIR: join(tmpdir(), 'sl-reports-e2e'),
        // Hermetic: no Redis/ClamAV needed, and limits high enough that repeated test logins never trip them.
        STORAGE_PROVIDER: 'local',
        MALWARE_SCANNER: 'none',
        RATE_LIMIT_PROVIDER: 'memory',
        RATE_LIMIT_LOGIN_IP: '100000/60',
        RATE_LIMIT_LOGIN_ACCOUNT: '100000/60',
        RATE_LIMIT_MUTATION: '100000/60',
        RATE_LIMIT_UPLOAD: '100000/60',
        RATE_LIMIT_REPORT: '100000/60',
        RATE_LIMIT_EXPENSIVE_READ: '100000/60',
      },
    },
    {
      command: 'bun run dev',
      url: 'http://127.0.0.1:3000/login',
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      env: { NEXT_PUBLIC_API_URL: API_URL, NEXT_PUBLIC_APP_URL: APP_URL },
    },
  ],
});
