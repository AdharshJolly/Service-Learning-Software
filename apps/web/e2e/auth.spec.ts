import { test, expect } from '@playwright/test';
import { API, APP, COOKIE, PASSWORD, USERS, apiFetch, apiLogin, resetAccountState, testSql, uiLogin } from './support/fixtures';

test.beforeEach(resetAccountState);

test.describe('authentication', () => {
  test('1. login with valid credentials succeeds (UI -> Next.js -> API -> PostgreSQL)', async ({ page }) => {
    await uiLogin(page, USERS.studentA.email);
    await expect(page).toHaveURL(`${APP}/student/dashboard`);
    await expect(page.getByRole('banner').getByText(USERS.studentA.email)).toBeVisible();
  });

  test('2. invalid credentials give a generic failure', async ({ page }) => {
    await uiLogin(page, USERS.studentA.email, 'definitely-wrong');
    await expect(page.getByText('Invalid email or password.')).toBeVisible();
    await expect(page).toHaveURL(`${APP}/login`);

    await uiLogin(page, 'nobody@e2e.test', PASSWORD);
    await expect(page.getByText('Invalid email or password.')).toBeVisible();
    expect((await page.context().cookies(API)).find((c) => c.name === COOKIE)).toBeUndefined();
  });

  test('3. an inactive user cannot authenticate (same generic message)', async ({ page }) => {
    await uiLogin(page, USERS.inactive.email);
    await expect(page.getByText('Invalid email or password.')).toBeVisible();
    await expect(page).toHaveURL(`${APP}/login`);
    expect((await page.context().cookies(API)).find((c) => c.name === COOKIE)).toBeUndefined();
  });

  test('4. an authenticated user can access the protected API', async ({ page }) => {
    await apiLogin(page, USERS.studentA.email);
    const me = await apiFetch(page, '/api/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(USERS.studentA.email);
  });

  test('5. an unauthenticated browser gets 401', async ({ page }) => {
    await page.goto('/login');
    const me = await apiFetch(page, '/api/me');
    expect(me.status).toBe(401);
    expect((await apiFetch(page, '/api/teams')).status).toBe(401);
  });

  test('5b. unauthenticated visitors of protected pages end up at /login', async ({ page }) => {
    await page.goto('/admin/dashboard');
    await expect(page).toHaveURL(`${APP}/login`);
    await page.goto('/student/dashboard');
    await expect(page).toHaveURL(`${APP}/login`);
  });

  test('6. logout succeeds and returns the user to /login', async ({ page }) => {
    await uiLogin(page, USERS.studentA.email);
    await expect(page).toHaveURL(`${APP}/student/dashboard`);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(`${APP}/login`);
    const me = await apiFetch(page, '/api/me');
    expect(me.status).toBe(401);
  });

  test('7. a revoked (logged-out) session cannot be reused, even by replaying the stolen cookie', async ({ page, browser }) => {
    await uiLogin(page, USERS.studentA.email);
    await expect(page).toHaveURL(`${APP}/student/dashboard`);
    const stolen = (await page.context().cookies(API)).find((c) => c.name === COOKIE)!;
    expect(stolen).toBeTruthy();

    // the thief's browser works while the session is live...
    const thief = await browser.newContext({ baseURL: APP, ignoreHTTPSErrors: process.env.E2E_IGNORE_HTTPS_ERRORS === '1' });
    await thief.addCookies([stolen]);
    const thiefPage = await thief.newPage();
    await thiefPage.goto('/login');
    expect((await apiFetch(thiefPage, '/api/me')).status).toBe(200);

    // ...the victim logs out...
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(`${APP}/login`);

    // ...and the stolen token is dead server-side.
    expect((await apiFetch(thiefPage, '/api/me')).status).toBe(401);
    await thief.close();
  });

  test('8. an expired session is rejected', async ({ page }) => {
    await apiLogin(page, USERS.spare.email);
    expect((await apiFetch(page, '/api/me')).status).toBe(200);
    const sql = testSql();
    try {
      await sql`UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE user_id = ${USERS.spare.id}`;
    } finally {
      await sql.end();
    }
    expect((await apiFetch(page, '/api/me')).status).toBe(401);
  });
});
