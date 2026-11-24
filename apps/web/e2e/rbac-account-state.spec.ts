import { test, expect } from '@playwright/test';
import { APP, IDS, USERS, apiFetch, apiLogin, resetAccountState, testSql } from './support/fixtures';

test.beforeEach(resetAccountState);

test.describe('RBAC', () => {
  test('23. a student can access their own team', async ({ page }) => {
    await apiLogin(page, USERS.studentA.email);
    expect((await apiFetch(page, `/api/teams/${IDS.teamA}`)).status).toBe(200);
    expect((await apiFetch(page, `/api/teams/${IDS.teamA}/weekly-updates`)).status).toBe(200);
    const list = await apiFetch(page, '/api/teams');
    expect(list.body.teams.map((t: { id: string }) => t.id)).toEqual([IDS.teamA]);
  });

  test('23b. a student lands on their own dashboard and is bounced from other roles\' pages', async ({ page }) => {
    await apiLogin(page, USERS.studentA.email);
    await page.goto('/student/dashboard');
    await expect(page.getByText('Team A').first()).toBeVisible();
    await page.goto('/admin/dashboard');
    await expect(page).toHaveURL(`${APP}/student/dashboard`); // UX redirect only; the API is the real gate
    await page.goto('/faculty/dashboard');
    await expect(page).toHaveURL(`${APP}/student/dashboard`);
  });

  test('24. a student cannot access another team\'s resources', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.studentA.email);
    expect((await apiFetch(page, `/api/teams/${IDS.teamB}`)).status).toBe(403);
    expect((await apiFetch(page, `/api/teams/${IDS.teamB}/weekly-updates`)).status).toBe(403);
    const upd = await apiFetch(page, '/api/weekly-updates', {
      method: 'POST', csrf,
      body: { teamId: IDS.teamB, reportingPeriodId: IDS.period, summary: 's', workCompleted: 'w', nextSteps: 'n', action: 'DRAFT' },
    });
    expect(upd.status).toBe(403);
    expect((await apiFetch(page, `/api/projects/${IDS.projectB}`, { method: 'PATCH', csrf, body: { title: 'hijack' } })).status).toBe(403);
  });

  test('25. faculty can access assigned resources', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.faculty1.email);
    expect((await apiFetch(page, `/api/teams/${IDS.teamA}`)).status).toBe(200);
    expect((await apiFetch(page, `/api/teams/${IDS.teamA}/weekly-updates`)).status).toBe(200);
    const review = await apiFetch(page, `/api/weekly-updates/${IDS.updateA}/review`, {
      method: 'POST', csrf, body: { remarks: 'looks good', status: 'REVIEWED' },
    });
    expect(review.status).toBe(200);
    await page.goto('/faculty/dashboard');
    await expect(page.getByText('Team A').first()).toBeVisible();
  });

  test('26. faculty cannot access unrelated resources', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.faculty1.email);
    expect((await apiFetch(page, `/api/teams/${IDS.teamB}`)).status).toBe(403);
    expect((await apiFetch(page, `/api/teams/${IDS.teamB}/weekly-updates`)).status).toBe(403);
    expect((await apiFetch(page, `/api/weekly-updates/${IDS.updateB}/review`, { method: 'POST', csrf, body: { remarks: 'x', status: 'REVIEWED' } })).status).toBe(403);
    expect((await apiFetch(page, `/api/projects/${IDS.projectB}/status`, { method: 'PATCH', csrf, body: { status: 'COMPLETED' } })).status).toBe(403);
  });

  test('27. an admin has access to everything it manages', async ({ page }) => {
    await apiLogin(page, USERS.admin.email);
    for (const path of [`/api/teams/${IDS.teamA}`, `/api/teams/${IDS.teamB}`, '/api/faculty', '/api/students', '/api/cycles']) {
      expect((await apiFetch(page, path)).status, path).toBe(200);
    }
    await page.goto('/admin/dashboard');
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  });

  test('28. changing resource IDs cannot bypass ownership checks (IDOR sweep)', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.studentB.email);
    const foreign = [
      [`/api/teams/${IDS.teamA}`, 'GET'],
      [`/api/teams/${IDS.teamA}/weekly-updates`, 'GET'],
    ] as const;
    for (const [path, method] of foreign) {
      expect((await apiFetch(page, path, { method })).status, path).toBe(403);
    }
    expect((await apiFetch(page, `/api/projects/${IDS.projectA}`, { method: 'PATCH', csrf, body: { title: 'x' } })).status).toBe(403);
    // Smuggling identity / team membership in the body or query string changes nothing:
    const forged = await apiFetch(page, `/api/teams/${IDS.teamA}?userId=${USERS.studentA.id}`);
    expect(forged.status).toBe(403);
    const forgedPost = await apiFetch(page, '/api/weekly-updates', {
      method: 'POST', csrf,
      body: { teamId: IDS.teamA, reportingPeriodId: IDS.period, summary: 's', workCompleted: 'w', nextSteps: 'n', action: 'DRAFT', userId: USERS.studentA.id, role: 'ADMIN' },
    });
    expect(forgedPost.status).toBe(403);
  });
});

test.describe('account state is enforced against the database on every request', () => {
  test('29. an inactive user is rejected after session creation', async ({ page }) => {
    await apiLogin(page, USERS.spare.email);
    expect((await apiFetch(page, '/api/me')).status).toBe(200);
    const sql = testSql();
    try {
      await sql`UPDATE users SET status = 'INACTIVE' WHERE id = ${USERS.spare.id}`;
    } finally {
      await sql.end();
    }
    expect((await apiFetch(page, '/api/me')).status).toBe(401);
  });

  test('30. a deleted user is rejected after session creation', async ({ page }) => {
    const sql = testSql();
    try {
      await sql`DELETE FROM users WHERE email = 'temp-deleted@e2e.test'`;
      await sql`INSERT INTO users (email, password_hash, role, status)
                SELECT 'temp-deleted@e2e.test', password_hash, 'STUDENT', 'ACTIVE' FROM users WHERE id = ${USERS.spare.id}`;
      await apiLogin(page, 'temp-deleted@e2e.test');
      expect((await apiFetch(page, '/api/me')).status).toBe(200);
      await sql`DELETE FROM users WHERE email = 'temp-deleted@e2e.test'`;
      expect((await apiFetch(page, '/api/me')).status).toBe(401);
    } finally {
      await sql.end();
    }
  });

  test('31. role changes in the database are reflected on the next request', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.spare.email);
    const cycle = { name: 'role-change', academicYear: '2026', department: 'CS', startDate: '2026-01-01', endDate: '2026-02-01' };
    expect((await apiFetch(page, '/api/me')).body.user.role).toBe('STUDENT');
    expect((await apiFetch(page, '/api/cycles', { method: 'POST', csrf, body: cycle })).status).toBe(403);

    const sql = testSql();
    try {
      await sql`UPDATE users SET role = 'ADMIN' WHERE id = ${USERS.spare.id}`;
    } finally {
      await sql.end();
    }
    expect((await apiFetch(page, '/api/me')).body.user.role).toBe('ADMIN');
    expect((await apiFetch(page, '/api/cycles', { method: 'POST', csrf, body: cycle })).status).toBe(200);
  });
});
