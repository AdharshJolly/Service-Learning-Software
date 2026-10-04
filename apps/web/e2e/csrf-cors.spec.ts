import { test, expect } from '@playwright/test';
import { API, APP, COOKIE, PASSWORD, USERS, apiFetch, apiLogin, netFetch, openEvilPage, resetAccountState } from './support/fixtures';

test.beforeEach(resetAccountState);

const cycle = (name: string) => ({ name, academicYear: '2026', department: 'CS', startDate: '2026-01-01', endDate: '2026-02-01' });

test.describe('CSRF', () => {
  test('15. a mutation with a valid CSRF token succeeds', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.admin.email);
    const res = await apiFetch(page, '/api/cycles', { method: 'POST', body: cycle('csrf-ok'), csrf });
    expect(res.status).toBe(200);
  });

  test('16. a missing CSRF token fails', async ({ page }) => {
    await apiLogin(page, USERS.admin.email);
    const res = await apiFetch(page, '/api/cycles', { method: 'POST', body: cycle('csrf-missing') });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CSRF_INVALID');
  });

  test('17. an invalid CSRF token fails', async ({ page }) => {
    await apiLogin(page, USERS.admin.email);
    const res = await apiFetch(page, '/api/cycles', { method: 'POST', body: cycle('csrf-bad'), csrf: 'not-the-token' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CSRF_INVALID');
  });
});

test.describe('Origin', () => {
  test('18. a disallowed Origin fails (cross-site login POST and CORS preflight both rejected)', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.admin.email);
    await openEvilPage(page); // a same-site sibling origin that is NOT on the API allowlist

    // The preflight a browser sends before a credentialed JSON request carrying the CSRF header.
    // Without the Origin allowlist this would be answered 204 (CORS alone only withholds ACAO).
    const pre = await netFetch(page, '/api/cycles', { method: 'POST', mode: 'preflight', csrf });
    expect(pre.status).toBe(403);
    expect(pre.headers['access-control-allow-origin']).toBeUndefined();

    // Login-CSRF: a preflight-less POST with *valid credentials* from the disallowed origin. With the
    // victim's cookies cleared no session/CSRF check applies, and no JSON content type is sent, so a 403
    // can only come from the Origin allowlist (otherwise: 400 or 200).
    await page.context().clearCookies();
    const login = await netFetch(page, '/api/auth/login', { method: 'POST', mode: 'simple', body: { email: USERS.admin.email, password: PASSWORD } });
    expect(login.status).toBe(403);
    expect(login.headers['set-cookie']).toBeUndefined();
    expect((await page.context().cookies(API)).some((c) => c.name === COOKIE)).toBe(false);
  });

  test('19. the allowed Origin succeeds', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.admin.email);
    expect(page.url().startsWith(APP)).toBe(true);
    expect((await apiFetch(page, '/api/cycles', { method: 'POST', body: cycle('good-origin'), csrf })).status).toBe(200);
  });
});

test.describe('CORS', () => {
  test('20. the allowed frontend origin is accepted and may read responses', async ({ page }) => {
    await page.goto('/login');
    const readable = await apiFetch(page, '/health');
    expect(readable.status).toBe(200); // status 0 would mean the browser blocked the read
    const wire = await netFetch(page, '/health');
    expect(wire.headers['access-control-allow-origin']).toBe(APP);
    expect(wire.headers['access-control-allow-credentials']).toBe('true');
  });

  test('21. a disallowed origin is rejected by the API and cannot read responses', async ({ page }) => {
    await openEvilPage(page);
    const get = await netFetch(page, '/health');
    expect(get.status).toBe(403);
    expect(get.headers['access-control-allow-origin']).toBeUndefined();
    expect(get.headers['access-control-allow-credentials']).toBeUndefined();
    expect(get.readable).toBe(false); // the browser refuses to expose the response to the page
  });

  test('22. credentialed CORS never uses a wildcard', async ({ page }) => {
    await page.goto('/login');
    for (const path of ['/health', '/api/me']) {
      const wire = await netFetch(page, path);
      expect(wire.headers['access-control-allow-origin']).toBe(APP);
      expect(wire.headers['access-control-allow-origin']).not.toBe('*');
    }
    const pre = await netFetch(page, '/api/cycles', { method: 'POST', mode: 'preflight' });
    expect(pre.status).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe(APP);
    expect(pre.headers['access-control-allow-credentials']).toBe('true');
    expect(pre.headers['access-control-allow-headers']?.toLowerCase()).toContain('x-csrf-token');
  });
});
