import { test, expect } from '@playwright/test';
import { API, APP, COOKIE, USERS, apiFetch, apiLogin, netFetch, openEvilPage, resetAccountState, testSql, uiLogin } from './support/fixtures';

test.beforeEach(resetAccountState);

test.describe('session cookie', () => {
  test('9-12. HttpOnly, Secure, host-only, Path=/, SameSite=Lax; never visible on the app origin', async ({ page }) => {
    await uiLogin(page, USERS.studentA.email);
    await expect(page).toHaveURL(`${APP}/student/dashboard`);
    const ctx = page.context();

    const apiCookie = (await ctx.cookies(API)).find((c) => c.name === COOKIE);
    expect(apiCookie, 'session cookie stored for the API origin').toBeTruthy();
    expect(apiCookie!.httpOnly).toBe(true); // 9
    expect(apiCookie!.secure).toBe(true); // 10
    expect(apiCookie!.sameSite).toBe('Lax');
    expect(apiCookie!.path).toBe('/');
    expect(apiCookie!.domain).toBe('api.service-learning.test'); // 11: host-only => no leading dot, exact host
    expect(apiCookie!.expires).toBeGreaterThan(Date.now() / 1000);

    // 12: the app origin never receives / stores it
    expect((await ctx.cookies(APP)).find((c) => c.name === COOKIE)).toBeUndefined();
    const all = await ctx.cookies();
    expect(all.filter((c) => c.name === COOKIE)).toHaveLength(1);
    expect(all.some((c) => c.domain.startsWith('.') && c.name === COOKIE)).toBe(false);

    // HttpOnly: invisible to scripts on either origin
    expect(await page.evaluate(() => document.cookie)).not.toContain('sl_session');
    await page.goto(`${API}/health`);
    expect(await page.evaluate(() => document.cookie)).not.toContain('sl_session');
  });

  test('13. the API receives the cookie on credentialed cross-origin calls from the app', async ({ page }) => {
    await apiLogin(page, USERS.studentA.email);
    const me = await apiFetch(page, '/api/me');
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(USERS.studentA.id);
  });

  test('13b. the app origin itself never receives the session cookie (Next.js sees no session)', async ({ page }) => {
    await apiLogin(page, USERS.studentA.email);
    const requestPromise = page.waitForRequest((r) => r.url() === `${APP}/login`);
    await page.goto('/login');
    const sent = await (await requestPromise).allHeaders();
    expect(sent.cookie ?? '').not.toContain('sl_session');
  });

  test('14. server-side revocation (database) invalidates a live session immediately', async ({ page }) => {
    await apiLogin(page, USERS.spare.email);
    expect((await apiFetch(page, '/api/me')).status).toBe(200);
    const sql = testSql();
    try {
      const rows = await sql`UPDATE sessions SET revoked_at = now() WHERE user_id = ${USERS.spare.id} AND revoked_at IS NULL RETURNING id`;
      expect(rows.length).toBe(1);
    } finally {
      await sql.end();
    }
    expect((await apiFetch(page, '/api/me')).status).toBe(401);
  });

  test('only the token hash is stored server-side', async ({ page }) => {
    await apiLogin(page, USERS.spare.email);
    const raw = (await page.context().cookies(API)).find((c) => c.name === COOKIE)!.value;
    const sql = testSql();
    try {
      const rows = await sql`SELECT token_hash FROM sessions WHERE user_id = ${USERS.spare.id}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(rows[0]!.token_hash).not.toBe(raw);
      const leaked = await sql`SELECT 1 FROM sessions WHERE token_hash = ${raw}`;
      expect(leaked).toHaveLength(0);
    } finally {
      await sql.end();
    }
  });

  test('full separate-origin flow: load, login, /api/me, CSRF mutation, bad origin, logout, 401', async ({ page }) => {
    await page.goto('/login'); // 1. frontend loads
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
    const csrf = await apiLogin(page, USERS.admin.email); // 2-4. login reaches API, cookie stored for API origin
    expect((await page.context().cookies(API)).some((c) => c.name === COOKIE)).toBe(true);
    const me = await apiFetch(page, '/api/me'); // 5-8
    expect(me.body.user.role).toBe('ADMIN');
    const cycle = { name: 'flow', academicYear: '2026', department: 'CS', startDate: '2026-01-01', endDate: '2026-02-01' };
    expect((await apiFetch(page, '/api/cycles', { method: 'POST', body: cycle })).status).toBe(403); // 9. CSRF required
    expect((await apiFetch(page, '/api/cycles', { method: 'POST', body: cycle, csrf })).status).toBe(200); // 10
    await openEvilPage(page); // 11. a request from a disallowed (same-site, sibling) origin
    const bad = await netFetch(page, '/api/cycles', { method: 'POST', mode: 'preflight', csrf });
    expect(bad.status).toBe(403);
    await page.goto('/login');
    expect((await apiFetch(page, '/api/auth/logout', { method: 'POST', csrf })).status).toBe(200); // 12
    expect((await apiFetch(page, '/api/me')).status).toBe(401); // 13
  });
});
