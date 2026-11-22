import { describe, it, expect } from 'vitest';
import { loadConfig, ConfigError } from '../../src/config';

const base = {
  DATABASE_URL: 'postgresql://u:p@db.internal:5432/app',
  FRONTEND_URL: 'https://app.example.com',
  SESSION_SECRET: 'x'.repeat(48),
  EVIDENCE_STORAGE_DIR: '/var/lib/service-learning/evidence',
  REPORT_STORAGE_DIR: '/var/lib/service-learning/reports',
};

// Production additionally requires explicit infrastructure choices (no silent defaults).
const prodInfra = {
  STORAGE_PROVIDER: 'local',
  MALWARE_SCANNER: 'clamav',
  RATE_LIMIT_PROVIDER: 'redis',
  REDIS_URL: 'redis://redis.internal:6379',
};

describe('loadConfig', () => {
  it('loads a valid configuration and normalises origins', () => {
    const c = loadConfig({ ...base, ...prodInfra, CORS_ORIGINS: 'https://admin.example.com/, https://app.example.com', NODE_ENV: 'production' });
    expect([...c.allowedOrigins].sort()).toEqual(['https://admin.example.com', 'https://app.example.com']);
    expect(c.isProduction).toBe(true);
    expect(c.port).toBe(3001);
    expect(c.sessionTtlMs).toBe(12 * 3600 * 1000);
  });

  it('fails fast and lists every problem when required variables are missing', () => {
    try {
      loadConfig({});
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      const msg = (e as ConfigError).message;
      expect(msg).toContain('DATABASE_URL');
      expect(msg).toContain('SESSION_SECRET');
      expect(msg).toContain('FRONTEND_URL');
    }
  });

  it('has no default database URL or secret', () => {
    expect(() => loadConfig({ FRONTEND_URL: base.FRONTEND_URL, SESSION_SECRET: base.SESSION_SECRET })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...base, SESSION_SECRET: undefined })).toThrow(/SESSION_SECRET/);
    expect(() => loadConfig({ ...base, SESSION_SECRET: 'short' })).toThrow(/at least 32/);
  });

  it('rejects wildcard, path-bearing and malformed origins', () => {
    expect(() => loadConfig({ ...base, CORS_ORIGINS: '*' })).toThrow(/wildcard/);
    expect(() => loadConfig({ ...base, CORS_ORIGINS: 'https://*.example.com' })).toThrow(/wildcard/);
    expect(() => loadConfig({ ...base, CORS_ORIGINS: 'https://a.example.com/path' })).toThrow(/origin only/);
    expect(() => loadConfig({ ...base, CORS_ORIGINS: 'not a url' })).toThrow(/valid URL/);
  });

  it('production with STORAGE_PROVIDER=s3 does not require the local storage directories', () => {
    const { EVIDENCE_STORAGE_DIR: _e, REPORT_STORAGE_DIR: _r, ...noDirs } = base;
    const s3 = { S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com', S3_REGION: 'auto', S3_BUCKET: 'service-learning', S3_ACCESS_KEY: 'k', S3_SECRET_KEY: 's' };
    expect(() => loadConfig({ ...noDirs, ...prodInfra, ...s3, STORAGE_PROVIDER: 's3', NODE_ENV: 'production' })).not.toThrow();
    expect(() => loadConfig({ ...noDirs, ...prodInfra, NODE_ENV: 'production' })).toThrow(/REPORT_STORAGE_DIR/);
  });

  it('production requires an explicit evidence storage directory; development defaults to a local one', () => {
    const { EVIDENCE_STORAGE_DIR: _omit, ...noDir } = base;
    expect(() => loadConfig({ ...noDir, ...prodInfra, NODE_ENV: 'production' })).toThrow(/EVIDENCE_STORAGE_DIR/);
    expect(loadConfig({ ...noDir, NODE_ENV: 'development' }).evidenceStorageDir).toBe('.storage/evidence');
    expect(loadConfig({ ...base, ...prodInfra, NODE_ENV: 'production' }).evidenceStorageDir).toBe('/var/lib/service-learning/evidence');
  });

  it('production requires an explicit report storage directory; development defaults to a local one', () => {
    const { REPORT_STORAGE_DIR: _omit, ...noDir } = base;
    expect(() => loadConfig({ ...noDir, ...prodInfra, NODE_ENV: 'production' })).toThrow(/REPORT_STORAGE_DIR/);
    expect(loadConfig({ ...noDir, NODE_ENV: 'development' }).reportStorageDir).toBe('.storage/reports');
    expect(loadConfig({ ...base, ...prodInfra, NODE_ENV: 'production' }).reportStorageDir).toBe('/var/lib/service-learning/reports');
  });

  it('production forbids localhost, http origins and placeholder secrets', () => {
    const prod = { ...base, ...prodInfra, NODE_ENV: 'production' };
    expect(() => loadConfig({ ...prod, FRONTEND_URL: 'http://app.example.com' })).toThrow(/https in production/);
    expect(() => loadConfig({ ...prod, FRONTEND_URL: 'https://localhost:3000' })).toThrow(/localhost in production/);
    expect(() => loadConfig({ ...prod, SESSION_SECRET: 'replace-with-a-long-random-secret-at-least-32-chars' })).toThrow(/placeholder/);
  });

  it('development may use http://localhost origins', () => {
    const c = loadConfig({ ...base, NODE_ENV: 'development', FRONTEND_URL: 'http://localhost:3000' });
    expect(c.allowedOrigins).toEqual(['http://localhost:3000']);
  });

  it('rejects invalid NODE_ENV / PORT', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
    expect(() => loadConfig({ ...base, PORT: '99999' })).toThrow(/PORT/);
  });

  describe('infrastructure settings', () => {
    const prod = { ...base, ...prodInfra, NODE_ENV: 'production' };

    it('requires an explicit storage provider in production and rejects unknown ones', () => {
      expect(() => loadConfig({ ...prod, STORAGE_PROVIDER: undefined })).toThrow(/STORAGE_PROVIDER/);
      expect(() => loadConfig({ ...base, STORAGE_PROVIDER: 'gcs' })).toThrow(/STORAGE_PROVIDER/);
      expect(loadConfig(base).storage.provider).toBe('local');
    });

    it('requires S3 settings when STORAGE_PROVIDER=s3 and never echoes secrets', () => {
      expect(() => loadConfig({ ...base, STORAGE_PROVIDER: 's3' })).toThrow(/S3_ENDPOINT/);
      const s3 = { ...base, STORAGE_PROVIDER: 's3', S3_ENDPOINT: 'http://localhost:9000', S3_BUCKET: 'bkt-test', S3_ACCESS_KEY: 'ak', S3_SECRET_KEY: 'super-secret-value' };
      const c = loadConfig(s3);
      expect(c.storage.provider).toBe('s3');
      expect(c.storage.s3?.forcePathStyle).toBe(true);
      expect(() => loadConfig({ ...s3, S3_BUCKET: 'Bad Bucket!', S3_SECRET_KEY: 'super-secret-value' })).not.toThrow(/super-secret-value/);
      expect(() => loadConfig({ ...prod, STORAGE_PROVIDER: 's3', S3_ENDPOINT: 'http://minio:9000', S3_BUCKET: 'bkt-test', S3_ACCESS_KEY: 'ak', S3_SECRET_KEY: 'sk' })).toThrow(/https/);
    });

    it('requires scanning and Redis rate limiting in production', () => {
      expect(() => loadConfig({ ...prod, MALWARE_SCANNER: 'none' })).toThrow(/MALWARE_SCAN/);
      expect(loadConfig({ ...prod, MALWARE_SCANNER: 'none', MALWARE_SCAN_REQUIRED: 'false' }).malware.required).toBe(false);
      expect(() => loadConfig({ ...prod, RATE_LIMIT_PROVIDER: 'memory' })).toThrow(/RATE_LIMIT_PROVIDER/);
      expect(() => loadConfig({ ...prod, REDIS_URL: undefined })).toThrow(/REDIS_URL/);
    });

    it('validates REDIS_URL and rate-limit policy syntax', () => {
      expect(() => loadConfig({ ...base, REDIS_URL: 'http://x' })).toThrow(/REDIS_URL/);
      expect(() => loadConfig({ ...base, RATE_LIMIT_LOGIN_IP: 'lots' })).toThrow(/RATE_LIMIT_LOGIN_IP/);
      expect(() => loadConfig({ ...base, RATE_LIMIT_UPLOAD: '0/60' })).toThrow(/RATE_LIMIT_UPLOAD/);
      expect(loadConfig({ ...base, RATE_LIMIT_UPLOAD: '5/30' }).rateLimit.policies.upload).toMatchObject({ capacity: 5 });
    });
  });
});
