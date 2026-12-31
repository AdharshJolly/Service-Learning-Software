import { test, expect, type Page } from '@playwright/test';
import { APP, IDS, USERS, apiFetch, apiLogin, resetAccountState, startProjects, testSql, uiLogin } from './support/fixtures';

/**
 * Milestone E: cycle/period visibility, weekly-update lifecycle + conflicts, faculty review scope and the
 * admin account lifecycle, through the real UI and real API. State is arranged directly in the TEST database.
 */
const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const OTHER_CYCLE = id(140);
async function arrange() {
  const sql = testSql();
  try {
    await sql`DELETE FROM service_learning_cycles WHERE id = ${OTHER_CYCLE}`;
    await sql`INSERT INTO service_learning_cycles (id, name, academic_year, department, start_date, end_date, status)
      VALUES (${OTHER_CYCLE}, 'Unrelated E2E Cycle', '2030', 'Other', now(), now() + interval '30 days', 'DRAFT')`;
    // Projects started 3 days ago: exactly week 1 exists, so the progress page is deterministic.
    await startProjects(sql);
    await sql`DELETE FROM faculty_reviews WHERE weekly_update_id IN (SELECT id FROM weekly_updates WHERE team_id = ${IDS.teamA})`;
    await sql`DELETE FROM weekly_updates WHERE team_id = ${IDS.teamA}`;
  } finally {
    await sql.end();
  }
}

async function restore() {
  const sql = testSql();
  try {
    await sql`DELETE FROM service_learning_cycles WHERE id = ${OTHER_CYCLE}`;
    await sql`DELETE FROM faculty_reviews WHERE weekly_update_id IN (SELECT id FROM weekly_updates WHERE team_id = ${IDS.teamA})`;
    await sql`DELETE FROM weekly_updates WHERE team_id = ${IDS.teamA}`;
    await sql`UPDATE projects SET status = 'APPROVED', started_at = NULL, completed_at = NULL WHERE id IN (${IDS.projectA}, ${IDS.projectB})`;
    // Seeded SUBMITTED week-1 update other specs (RBAC) rely on.
    await sql`INSERT INTO weekly_updates (id, team_id, week_number, submitted_by_id, summary, work_completed, next_steps, status, submitted_at)
      SELECT ${IDS.updateA}, ${IDS.teamA}, 1, sp.id, 'A summary', 'A work', 'A next', 'SUBMITTED', now()
      FROM student_profiles sp WHERE sp.user_id = ${USERS.studentA.id}`;
  } finally {
    await sql.end();
  }
}

async function update() {
  const sql = testSql();
  try {
    const [u] = await sql`SELECT id, status, summary FROM weekly_updates WHERE team_id = ${IDS.teamA} AND week_number = 1`;
    return u as { id: string; status: string; summary: string } | undefined;
  } finally {
    await sql.end();
  }
}

async function seedUpdate(status: string, summary = 'Seeded summary') {
  const sql = testSql();
  try {
    await sql`INSERT INTO weekly_updates (team_id, week_number, summary, work_completed, next_steps, status, submitted_at)
      VALUES (${IDS.teamA}, 1, ${summary}, 'work', 'next', ${status}::weekly_update_status, now())`;
  } finally {
    await sql.end();
  }
}

test.beforeEach(async () => {
  await resetAccountState();
  await arrange();
});
test.afterEach(restore);

async function fillProgress(page: Page, summary: string) {
  await page.getByLabel('Summary of Progress').fill(summary);
  await page.getByLabel('Work Completed').fill('Did the work');
  await page.getByLabel('Next Steps').fill('Do more');
}

test.describe('student', () => {
  test('a second writer who loses to a teammate sees the conflict and keeps their text', async ({ page }) => {
    await uiLogin(page, USERS.studentA.email);
    await page.waitForURL('**/student/**');
    await page.goto('/student/progress');
    await fillProgress(page, 'My unsent summary');
    // A teammate's submission lands while this form is open.
    await seedUpdate('SUBMITTED', 'Teammate summary');
    await page.getByRole('button', { name: 'Submit for review' }).click();

    const week = page.getByTestId('week-report-1');
    await expect(week.getByText('Weekly update changed; reload and try again')).toBeVisible();
    await expect(week.getByText('My unsent summary')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('week-report-1').getByText('My unsent summary')).toBeVisible();
    // Discarding it is final.
    await page.getByRole('button', { name: 'Discard it' }).click();
    await page.reload();
    await expect(page.getByText('Update locked')).toBeVisible();
    await expect(page.getByText('My unsent summary')).toHaveCount(0);
    expect((await update())?.summary).toBe('Teammate summary');
  });
  test('41. sees only their own cycle/period, drafts and submits an update, and cannot read another team', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.studentA.email);
    const cycles = await apiFetch(page, '/api/cycles');
    expect(cycles.body.cycles.map((c: { id: string }) => c.id)).toEqual([IDS.cycle]);
    const weeks = await apiFetch(page, `/api/teams/${IDS.teamA}/weekly-updates`);
    expect(weeks.body.weeks.map((w: { weekNumber: number }) => w.weekNumber)).toEqual([1]);
    expect((await apiFetch(page, `/api/teams/${IDS.teamB}/weekly-updates`)).status).toBe(403);
    // a week that has not begun yet is refused
    const futureWeek = await apiFetch(page, '/api/weekly-updates', {
      method: 'POST', csrf,
      body: { teamId: IDS.teamA, weekNumber: 9, summary: 's', workCompleted: 'w', nextSteps: 'n', action: 'DRAFT' },
    });
    expect(futureWeek.status).toBe(400);
    expect(futureWeek.body.code).toBe('INVALID_WEEK');

    await page.goto('/student/progress');
    await fillProgress(page, 'Draft summary');
    await page.getByRole('button', { name: 'Save Draft' }).click();
    await expect.poll(async () => (await update())?.status).toBe('DRAFT');

    await page.getByLabel('Summary of Progress').fill('Final summary');
    await page.getByRole('button', { name: /Submit for review/i }).click();
    await expect(page.getByText('Update Locked')).toBeVisible();
    expect(await update()).toMatchObject({ status: 'SUBMITTED', summary: 'Final summary' });
  });

  test('42. a save made after the update changed underneath them gets a visible conflict and overwrites nothing', async ({ page }) => {
    await seedUpdate('DRAFT', 'My draft');
    await uiLogin(page, USERS.studentA.email);
    await expect(page).toHaveURL(`${APP}/student/dashboard`);
    await page.goto('/student/progress');
    await expect(page.getByLabel('Summary of Progress')).toHaveValue('My draft');

    // a teammate submits it in another session while this form is still open
    const sql = testSql();
    try { await sql`UPDATE weekly_updates SET status = 'SUBMITTED', summary = 'Teammate submitted' WHERE team_id = ${IDS.teamA} AND week_number = 1`; }
    finally { await sql.end(); }

    await page.getByLabel('Summary of Progress').fill('Stale overwrite attempt');
    await page.getByRole('button', { name: 'Save Draft' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /already submitted or reviewed/ })).toBeVisible();
    await expect(page.getByText('Update Locked')).toBeVisible(); // UI re-synced to the server state
    expect(await update()).toMatchObject({ status: 'SUBMITTED', summary: 'Teammate submitted' });
  });
});

test.describe('faculty', () => {
  test('43. reviews an assigned team\'s update in the UI; cannot review or see unrelated data', async ({ page }) => {
    await seedUpdate('SUBMITTED', 'Please review me');
    const csrf = await apiLogin(page, USERS.faculty1.email);
    const cycles = await apiFetch(page, '/api/cycles');
    expect(cycles.body.cycles.map((c: { id: string }) => c.id)).toEqual([IDS.cycle]);

    // unrelated team's update (assigned to faculty2)
    const foreign = await apiFetch(page, `/api/weekly-updates/${IDS.updateB}/review`, { method: 'POST', csrf, body: { remarks: 'x', status: 'REVIEWED' } });
    expect(foreign.status).toBe(403);

    await page.goto(`/faculty/teams/${IDS.teamA}#weekly-progress`);
    await expect(page.getByText('Please review me')).toBeVisible();
    await page.getByTestId('weekly-row').filter({ hasText: 'Please review me' }).getByRole('button', { name: 'Review', exact: true }).click();
    await page.getByLabel('Remarks').fill('Well done');
    await page.getByRole('button', { name: 'Submit Review' }).click();
    await expect(page.getByText('Well done')).toBeVisible();
    expect(await update()).toMatchObject({ status: 'REVIEWED' });

    // a second review of the now-reviewed update is a conflict, not a silent overwrite
    const again = await apiFetch(page, `/api/weekly-updates/${(await update())!.id}/review`, { method: 'POST', csrf, body: { remarks: 'again', status: 'NEEDS_REVISION' } });
    expect(again.status).toBe(409);
  });
});

test.describe('admin', () => {
  test('44. deactivates a user in the UI: their session dies, login is refused, history stays; reactivation works', async ({ page, browser }, testInfo) => {
    const sql = testSql();
    try {
      await sql`DELETE FROM project_status_history WHERE comment = 'e2e history by spare'`;
      await sql`INSERT INTO project_status_history (project_id, from_status, to_status, actor_user_id, comment)
        VALUES (${IDS.projectA}, NULL, 'PROPOSED', ${USERS.spare.id}, 'e2e history by spare')`;
    } finally { await sql.end(); }

    // the user is signed in, in their own browser context
    const victimContext = await browser.newContext({ ...testInfo.project.use });
    const victim = await victimContext.newPage();
    try {
      await uiLogin(victim, USERS.spare.email);
      await expect(victim).toHaveURL(`${APP}/student/dashboard`);

      await uiLogin(page, USERS.admin.email);
      await expect(page).toHaveURL(`${APP}/admin/dashboard`);
      await page.getByRole('link', { name: 'Manage accounts' }).click();
      const row = page.getByTestId(`user-row-${USERS.spare.email}`);
      await row.getByRole('button', { name: 'Deactivate' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Deactivate account' }).click();
      await expect(page.getByRole('status')).toContainText('deactivated');
      await expect(row.getByRole('button', { name: 'Reactivate' })).toBeVisible();

      // the deactivated user's existing session is rejected immediately, in the UI and at the API
      await victim.goto('/student/dashboard');
      await expect(victim).toHaveURL(`${APP}/login`);
      expect((await apiFetch(victim, '/api/me')).status).toBe(401);
      // ...and they cannot sign in again
      await uiLogin(victim, USERS.spare.email);
      await expect(victim).toHaveURL(`${APP}/login`);
      await expect(victim.getByText(/invalid email or password/i)).toBeVisible();

      // history written by the user is intact and still attributed
      const check = testSql();
      try {
        const rows = await check`SELECT u.status, u.email FROM project_status_history h JOIN users u ON u.id = h.actor_user_id WHERE h.comment = 'e2e history by spare'`;
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ status: 'INACTIVE', email: USERS.spare.email });
      } finally { await check.end(); }

      // reactivation lets them sign in again (with a new session)
      await row.getByRole('button', { name: 'Reactivate' }).click();
      await expect(row.getByRole('button', { name: 'Deactivate' })).toBeVisible();
      await uiLogin(victim, USERS.spare.email);
      await expect(victim).toHaveURL(`${APP}/student/dashboard`);
    } finally {
      await victimContext.close();
      const cleanup = testSql();
      try { await cleanup`DELETE FROM project_status_history WHERE comment = 'e2e history by spare'`; } finally { await cleanup.end(); }
    }
  });

  test('45. cannot deactivate themselves; cannot move a team that has a project to another cycle', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.admin.email);
    const self = await apiFetch(page, `/api/users/${USERS.admin.id}/status`, { method: 'PATCH', csrf, body: { status: 'INACTIVE' } });
    expect(self.status).toBe(409);
    expect(self.body.code).toBe('CANNOT_DEACTIVATE_SELF');

    const move = await apiFetch(page, `/api/teams/${IDS.teamA}`, { method: 'PATCH', csrf, body: { name: 'Team A', cycleId: OTHER_CYCLE } });
    expect(move.status).toBe(409);
    expect(move.body.code).toBe('TEAM_CYCLE_LOCKED');
    const sql = testSql();
    try {
      const [t] = await sql`SELECT cycle_id FROM teams WHERE id = ${IDS.teamA}`;
      expect(t!.cycle_id).toBe(IDS.cycle);
    } finally { await sql.end(); }

    const all = await apiFetch(page, '/api/cycles');
    expect(all.body.cycles.map((c: { id: string }) => c.id)).toContain(OTHER_CYCLE); // admin sees everything
  });
});
