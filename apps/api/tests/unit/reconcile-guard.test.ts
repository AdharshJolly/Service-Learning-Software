import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const run = (nodeEnv: string, ...args: string[]) => spawnSync('bun', ['run', 'src/tools/reconcile-storage.ts', ...args], {
  cwd: path.resolve(import.meta.dirname, '../..'),
  encoding: 'utf8',
  timeout: 60_000,
  env: {
    ...process.env,
    NODE_ENV: nodeEnv,
    CORS_ORIGINS: '',
    DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:1/none',
    SESSION_SECRET: 'reconcile-guard-test-secret-0123456789abcdef',
    FRONTEND_URL: 'https://app.example.test',
    STORAGE_PROVIDER: 'local',
    EVIDENCE_STORAGE_DIR: 'unused',
    REPORT_STORAGE_DIR: 'unused',
    MALWARE_SCAN_REQUIRED: 'false',
    RATE_LIMIT_PROVIDER: 'redis',
    REDIS_URL: 'redis://127.0.0.1:1/0',
  },
});

describe('storage:reconcile in a live environment', () => {
  it.each(['production', ' production '])('refuses to delete with NODE_ENV=%j', (nodeEnv) => {
    const res = run(nodeEnv, '--delete-orphans');
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('Deleting is blocked');
  }, 90_000);
});
