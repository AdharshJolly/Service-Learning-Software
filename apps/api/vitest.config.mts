import { defineConfig } from 'vitest/config';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { TEST_DATABASE_URL as testDatabaseUrl } from './tests/support/test-url';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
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
            FRONTEND_URL: 'https://app.service-learning.test',
            CORS_ORIGINS: '',
            SESSION_SECRET: 'integration-test-session-secret-0123456789abcdef',
            SESSION_TTL_HOURS: '12',
            EVIDENCE_STORAGE_DIR: join(tmpdir(), 'sl-evidence-integration'),
            REPORT_STORAGE_DIR: join(tmpdir(), 'sl-reports-integration'),
          },
        },
      },
    ],
  },
});
