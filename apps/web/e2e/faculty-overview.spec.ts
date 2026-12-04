import { test, expect } from '@playwright/test';
import { APP, IDS, USERS, apiFetch, resetAccountState, testSql, uiLogin } from './support/fixtures';
import type { Page } from '@playwright/test';

/**
 * Milestone H: the faculty-wide overview through the real UI and API. State is arranged directly in the TEST
 * database; the app under test is never bypassed.
 */
async function signIn(page: Page, email: string, landing: string) {
  await uiLogin(page, email);
  await expect(page).toHaveURL(`${APP}${landing}`);
}

async function arrange() {
  const sql = testSql();
  try {
    await sql`DELETE FROM evidence`;
    await sql`DELETE FROM field_visits`;
    await sql`DELETE FROM communities`;
    await sql`DELETE FROM project_status_history WHERE project_id IN (${IDS.projectA}, ${IDS.projectB})`;
    await sql`UPDATE projects SET status = 'IN_PROGRESS', feedback = NULL, title = CASE WHEN id = ${IDS.projectA} THEN 'Project A' ELSE 'Project B' END WHERE id IN (${IDS.projectA}, ${IDS.projectB})`;
    await sql`INSERT INTO communities (project_id, name, location) VALUES (${IDS.projectA}, 'Community A', 'Village A'), (${IDS.projectB}, 'Community B', 'Village B')`;
    await sql`DELETE FROM faculty_reviews WHERE weekly_update_id IN (SELECT id FROM weekly_updates WHERE reporting_period_id = ${IDS.period})`;
    await sql`DELETE FROM weekly_updates WHERE reporting_period_id = ${IDS.period}`;
    await sql`INSERT INTO weekly_updates (id, team_id, reporting_period_id, summary, work_completed, next_steps, status, submitted_at) VALUES
      (${IDS.updateA}, ${IDS.teamA}, ${IDS.period}, 'Overview summary A', 'work A', 'next A', 'SUBMITTED', now()),
      (${IDS.updateB}, ${IDS.teamB}, ${IDS.period}, 'Overview summary B secret', 'work B', 'next B', 'SUBMITTED', now())`;
    await sql`INSERT INTO faculty_assignments (team_id, faculty_id) SELECT ${IDS.teamA}, id FROM faculty_profiles WHERE user_id = ${USERS.faculty1.id} ON CONFLICT DO NOTHING`;
  } finally {
    await sql.end();
  }
}

async function cleanup() {
  const sql = testSql();
  try {
    await sql`DELETE FROM communities`;
    await sql`DELETE FROM project_status_history WHERE project_id IN (${IDS.projectA}, ${IDS.projectB})`;
    await sql`UPDATE projects SET status = 'APPROVED', feedback = NULL WHERE id IN (${IDS.projectA}, ${IDS.projectB})`;
    await sql`INSERT INTO faculty_assignments (team_id, faculty_id) SELECT ${IDS.teamA}, id FROM faculty_profiles WHERE user_id = ${USERS.faculty1.id} ON CONFLICT DO NOTHING`;
  } finally {
    await sql.end();
  }
}

test.beforeEach(async () => { await resetAccountState(); await arrange(); });
test.afterAll(async () => { await cleanup(); });

test.describe('faculty overview', () => {
  test('55. the dashboard renders the real overview and drills down to the monitoring page', async ({ page }) => {
    await signIn(page, USERS.faculty1.email, '/faculty/dashboard');

    await expect(page.getByTestId('stat-total-teams')).toContainText('1');
    await expect(page.getByTestId('stat-active-projects')).toContainText('1');
    await expect(page.getByTestId('stat-pending-reviews')).toContainText('1');
    await expect(page.getByTestId('stat-needs-attention')).toContainText('1');

    const item = page.getByTestId('overview-attention-item');
    await expect(item).toHaveCount(1);
    await expect(item).toHaveAttribute('data-code', 'WEEKLY_UPDATE_UNREVIEWED');
    await expect(item).toContainText('Team A');
    await expect(item).toContainText('Project A');
    await expect(item).toContainText('waiting for review');

    const row = page.getByTestId('overview-team');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Team A');
    await expect(row.getByTestId('team-community')).toContainText('Community registered');
    await expect(row.getByTestId('team-weekly')).toContainText('1 awaiting review');
    await expect(row.getByTestId('team-attention-count')).toContainText('1 item needs attention');

    // Drill-down is the existing G monitoring page; reviewing there changes the dashboard.
    await item.getByRole('link', { name: /Review weekly update/ }).click();
    await expect(page).toHaveURL(`${APP}/faculty/teams/${IDS.teamA}#week-${IDS.period}`);
    const weekly = page.getByTestId('weekly-row').filter({ hasText: 'Overview summary A' });
    await expect(weekly).toBeFocused();
    await weekly.getByRole('button', { name: 'Review', exact: true }).click();
    await page.getByLabel('Remarks').fill('Overview review');
    await page.getByRole('button', { name: 'Submit Review' }).click();
    await expect(weekly).toHaveAttribute('data-progress', 'REVIEWED');

    await page.goto('/faculty/dashboard');
    await expect(page.getByTestId('stat-pending-reviews')).toContainText('0');
    await expect(page.getByTestId('stat-needs-attention')).toContainText('0');
    await expect(page.getByTestId('overview-attention')).toContainText('Nothing needs your attention');
    await page.getByTestId('overview-team').getByRole('link', { name: /Review progress/ }).click();
    await expect(page).toHaveURL(`${APP}/faculty/teams/${IDS.teamA}`);
  });

  test('56. faculty never see another faculty member\'s teams; students are denied', async ({ page }) => {
    await signIn(page, USERS.faculty1.email, '/faculty/dashboard');
    for (const secret of ['Team B', 'Project B', 'Community B', 'Overview summary B secret']) await expect(page.getByText(secret)).toHaveCount(0);

    const res = await apiFetch(page, '/api/faculty/overview');
    expect(res.status).toBe(200);
    const body = JSON.stringify(res.body);
    expect(body).toContain(IDS.teamA);
    for (const secret of [IDS.teamB, 'Team B', 'Project B', 'secret']) expect(body).not.toContain(secret);
    // A guessed faculty/team id in the query changes nothing.
    const guessed = await apiFetch(page, `/api/faculty/overview?facultyId=${USERS.faculty2.id}&teamId=${IDS.teamB}`);
    expect(JSON.stringify(guessed.body)).not.toContain(IDS.teamB);

    await page.context().clearCookies();
    await signIn(page, USERS.studentA.email, '/student/dashboard');
    expect((await apiFetch(page, '/api/faculty/overview')).status).toBe(403);
  });

  test('57. faculty with no assigned teams see the empty state', async ({ page }) => {
    const sql = testSql();
    try { await sql`DELETE FROM faculty_assignments WHERE team_id = ${IDS.teamA}`; } finally { await sql.end(); }
    await signIn(page, USERS.faculty1.email, '/faculty/dashboard');
    await expect(page.getByTestId('overview-empty')).toContainText('No teams assigned');
    await expect(page.getByTestId('stat-total-teams')).toContainText('0');
    await expect(page.getByTestId('stat-pending-reviews')).toContainText('0');
    await expect(page.getByTestId('overview-team')).toHaveCount(0);
  });

  test('58. a team without an active project is shown with its decision waiting', async ({ page }) => {
    const sql = testSql();
    try { await sql`UPDATE projects SET status = 'PROPOSED' WHERE id = ${IDS.projectA}`; } finally { await sql.end(); }
    await signIn(page, USERS.faculty1.email, '/faculty/dashboard');
    await expect(page.getByTestId('stat-active-projects')).toContainText('0');
    await expect(page.getByTestId('stat-active-projects')).toContainText('1 without an active project');
    await expect(page.getByTestId('overview-attention-item').filter({ hasText: 'waiting for your decision' })).toHaveCount(1);
    await expect(page.getByTestId('overview-team')).toContainText('Proposed');
  });
});
