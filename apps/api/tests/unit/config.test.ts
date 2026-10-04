import { describe, it, expect } from 'vitest';
import { loadConfig, ConfigError } from '../../src/config';

const base = {
  DATABASE_URL: 'postgresql://u:p@db.internal:5432/app',
  FRONTEND_URL: 'https://app.example.com',
  SESSION_SECRET: 'x'.repeat(48),
  EVIDENCE_STORAGE_DIR: '/var/lib/service-learning/evidence',
  REPORT_STORAGE_DIR: '/var/lib/service-learning/reports',
};

describe('loadConfig', () => {
  it('loads a valid configuration and normalises origins', () => {
    const c = loadConfig({ ...base, CORS_ORIGINS: 'https://admin.example.com/, https://app.example.com', NODE_ENV: 'production' });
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

  it('production requires an explicit evidence storage directory; development defaults to a local one', () => {
    const { EVIDENCE_STORAGE_DIR: _omit, ...noDir } = base;
    expect(() => loadConfig({ ...noDir, NODE_ENV: 'production' })).toThrow(/EVIDENCE_STORAGE_DIR/);
    expect(loadConfig({ ...noDir, NODE_ENV: 'development' }).evidenceStorageDir).toBe('.storage/evidence');
    expect(loadConfig({ ...base, NODE_ENV: 'production' }).evidenceStorageDir).toBe('/var/lib/service-learning/evidence');
  });

  it('production requires an explicit report storage directory; development defaults to a local one', () => {
    const { REPORT_STORAGE_DIR: _omit, ...noDir } = base;
    expect(() => loadConfig({ ...noDir, NODE_ENV: 'production' })).toThrow(/REPORT_STORAGE_DIR/);
    expect(loadConfig({ ...noDir, NODE_ENV: 'development' }).reportStorageDir).toBe('.storage/reports');
    expect(loadConfig({ ...base, NODE_ENV: 'production' }).reportStorageDir).toBe('/var/lib/service-learning/reports');
  });

  it('production forbids localhost, http origins and placeholder secrets', () => {
    const prod = { ...base, NODE_ENV: 'production' };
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
});
