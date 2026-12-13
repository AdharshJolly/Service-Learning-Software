import { defineConfig } from 'vitest/config';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { TEST_APP_ORIGIN, TEST_DATABASE_URL as testDatabaseUrl } from './tests/support/test-url';

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.d.ts', 'src/tools/**'],
      reporter: ['lcov', 'text-summary', 'json-summary'],
      // Floors sit ~2 points under the measured full-suite coverage (Dec 2026). Enforced only with --coverage (CI).
      thresholds: { statements: 89, branches: 82, functions: 91, lines: 93 },
    },
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
        },
      },
      {
        // Needs local Docker services: docker compose up -d redis && docker compose --profile s3 up -d minio
        test: {
          name: 'infra',
          include: ['tests/infra/**/*.test.ts'],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          globalSetup: ['tests/support/global-setup.ts'],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
          // The app under test is configured ONLY from these values — never from the developer's .env.
          env: {
            NODE_ENV: 'test',
            DATABASE_URL: testDatabaseUrl,
            TEST_DATABASE_URL: testDatabaseUrl,
            FRONTEND_URL: TEST_APP_ORIGIN,
            CORS_ORIGINS: '',
            SESSION_SECRET: 'integration-test-session-secret-0123456789abcdef',
            SESSION_TTL_HOURS: '12',
            EVIDENCE_STORAGE_DIR: join(tmpdir(), 'sl-evidence-integration'),
            REPORT_STORAGE_DIR: join(tmpdir(), 'sl-reports-integration'),
            STORAGE_PROVIDER: 'local',
            MALWARE_SCANNER: 'none',
            // Per-process limiter with ceilings far above anything the suite does; limiter behaviour has its own tests.
            RATE_LIMIT_PROVIDER: 'memory',
            RATE_LIMIT_LOGIN_IP: '100000/60',
            RATE_LIMIT_LOGIN_ACCOUNT: '100000/60',
            RATE_LIMIT_MUTATION: '100000/60',
            RATE_LIMIT_UPLOAD: '100000/60',
            RATE_LIMIT_REPORT: '100000/60',
            RATE_LIMIT_EXPENSIVE_READ: '100000/60',
          },
        },
      },
    ],
  },
});
