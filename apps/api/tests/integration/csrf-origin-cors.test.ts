import { describe, it, expect, beforeAll } from 'vitest';
import { resetAndSeed, FX } from '../support/fixtures';
import { call, login, APP_ORIGIN } from '../support/http';

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
});

const cycleBody = { name: 'csrf cycle', academicYear: '2026', department: 'CS', startDate: '2026-01-01', endDate: '2026-02-01' };

describe('CSRF protection', () => {
  it('accepts a mutation with the session\'s CSRF token', async () => {
    const admin = await login(FX.users.admin.email);
    const res = await call('/api/cycles', { method: 'POST', session: admin, csrf: admin.csrf, body: cycleBody });
    expect(res.status).toBe(200);
  });

  it('rejects a mutation with no CSRF token', async () => {
    const admin = await login(FX.users.admin.email);
    const res = await call('/api/cycles', { method: 'POST', session: admin, body: cycleBody });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'CSRF_INVALID' });
  });

  it('rejects an invalid CSRF token', async () => {
    const admin = await login(FX.users.admin.email);
    const res = await call('/api/cycles', { method: 'POST', session: admin, csrf: 'AAAA' + admin.csrf.slice(4), body: cycleBody });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'CSRF_INVALID' });
  });

  it('rejects another session\'s CSRF token (tokens are per session)', async () => {
    const admin = await login(FX.users.admin.email);
    const other = await login(FX.users.studentA.email);
    expect(admin.csrf).not.toBe(other.csrf);
    const res = await call('/api/cycles', { method: 'POST', session: admin, csrf: other.csrf, body: cycleBody });
    expect(res.status).toBe(403);
  });

  it('applies to PATCH and DELETE-style mutations too, not only POST', async () => {
    const admin = await login(FX.users.admin.email);
    const res = await call(`/api/teams/${FX.teamA}`, {
      method: 'PATCH', session: admin,
      body: { name: 'renamed', cycleId: FX.cycle },
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'CSRF_INVALID' });
  });

  it('does not require a CSRF token for reads', async () => {
    const admin = await login(FX.users.admin.email);
    expect((await call('/api/cycles', { session: admin })).status).toBe(200);
  });

  it('unauthenticated mutations get 401, not a session-less pass', async () => {
    const res = await call('/api/cycles', { method: 'POST', body: cycleBody });
    expect(res.status).toBe(401);
  });
});

describe('Origin validation', () => {
  it('rejects a disallowed Origin even with valid session and CSRF token', async () => {
    const admin = await login(FX.users.admin.email);
    const res = await call('/api/cycles', { method: 'POST', session: admin, csrf: admin.csrf, origin: 'https://evil.example', body: cycleBody });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });

  it('rejects a mutation with no Origin header', async () => {
    const admin = await login(FX.users.admin.email);
    const res = await call('/api/cycles', { method: 'POST', session: admin, csrf: admin.csrf, origin: null, body: cycleBody });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'ORIGIN_MISSING' });
  });

  it('rejects login from a disallowed Origin (login CSRF)', async () => {
    const res = await call('/api/auth/login', { method: 'POST', origin: 'https://evil.example', body: { email: FX.users.studentA.email, password: FX.password } });
    expect(res.status).toBe(403);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('accepts the allowed Origin', async () => {
    const admin = await login(FX.users.admin.email);
    const res = await call('/api/cycles', { method: 'POST', session: admin, csrf: admin.csrf, origin: APP_ORIGIN, body: cycleBody });
    expect(res.status).toBe(200);
  });
});

describe('CORS', () => {
  it('reflects only the allowed origin and allows credentials', async () => {
    const res = await call('/health', { origin: APP_ORIGIN });
    expect(res.headers.get('access-control-allow-origin')).toBe(APP_ORIGIN);
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('never uses a wildcard', async () => {
    for (const origin of [APP_ORIGIN, null]) {
      const res = await call('/health', { origin });
      expect(res.headers.get('access-control-allow-origin')).not.toBe('*');
    }
  });

  it('answers a preflight from the allowed origin', async () => {
    const res = await call('/api/cycles', {
      method: 'OPTIONS', origin: APP_ORIGIN,
      headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-csrf-token' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe(APP_ORIGIN);
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    expect(res.headers.get('access-control-allow-headers')?.toLowerCase()).toContain('x-csrf-token');
  });

  it('rejects requests (including preflights) from a disallowed origin', async () => {
    const pre = await call('/api/cycles', {
      method: 'OPTIONS', origin: 'https://evil.example',
      headers: { 'Access-Control-Request-Method': 'POST' },
    });
    expect(pre.status).toBe(403);
    expect(pre.headers.get('access-control-allow-origin')).toBeNull();

    const get = await call('/health', { origin: 'https://evil.example' });
    expect(get.status).toBe(403);
    expect(get.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('response hardening', () => {
  it('sets baseline security headers and disables caching', async () => {
    const res = await call('/health', { origin: null });
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
