import { test, expect } from '@playwright/test';
import { APP, IDS, USERS, apiFetch, resetAccountState, startProjects, testSql, uiLogin } from './support/fixtures';
import type { Page } from '@playwright/test';

/**
 * Milestone G: faculty monitoring through the real UI and API. State is arranged directly in the TEST database;
 * the app under test is never bypassed.
 */
const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const G = { visitA: id(401), visitB: id(402), evidenceA: id(411), evidenceB: id(412) };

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
    await sql`UPDATE projects SET title = 'Project A' WHERE id = ${IDS.projectA}`;
    await sql`UPDATE projects SET title = 'Project B' WHERE id = ${IDS.projectB}`;
    await sql`UPDATE projects SET feedback = NULL WHERE id IN (${IDS.projectA}, ${IDS.projectB})`;
    await startProjects(sql);
    await sql`INSERT INTO communities (project_id, name, location) VALUES (${IDS.projectA}, 'Community A', 'Village A'), (${IDS.projectB}, 'Community B', 'Village B')`;

    // One SUBMITTED update per team for week 1 (a fresh row each time).
    await sql`DELETE FROM faculty_reviews WHERE weekly_update_id IN (SELECT id FROM weekly_updates WHERE week_number = 1)`;
    await sql`DELETE FROM weekly_updates WHERE week_number = 1`;
    await sql`INSERT INTO weekly_updates (id, team_id, week_number, summary, work_completed, next_steps, status, submitted_at) VALUES
      (${IDS.updateA}, ${IDS.teamA}, 1, 'Monitoring summary A', 'work A', 'next A', 'SUBMITTED', now()),
      (${IDS.updateB}, ${IDS.teamB}, 1, 'Monitoring summary B secret', 'work B', 'next B', 'SUBMITTED', now())`;

    const [a] = await sql`SELECT id FROM student_profiles WHERE user_id = ${USERS.studentA.id}`;
    const [b] = await sql`SELECT id FROM student_profiles WHERE user_id = ${USERS.studentB.id}`;
    await sql`INSERT INTO field_visits (id, project_id, created_by_id, visited_at, title, purpose) VALUES
      (${G.visitA}, ${IDS.projectA}, ${a!.id}, now() - interval '2 days', 'Monitoring visit A', 'Purpose A'),
      (${G.visitB}, ${IDS.projectB}, ${b!.id}, now() - interval '2 days', 'Monitoring visit B', 'Purpose B')`;
    await sql`INSERT INTO evidence (id, visit_id, uploaded_by_id, type, file_name, mime_type, size_bytes, content_sha256, storage_key, caption) VALUES
      (${G.evidenceA}, ${G.visitA}, ${a!.id}, 'PHOTO', 'monitor-a.png', 'image/png', 2048, ${'c'.repeat(64)}, ${'evidence/' + id(421)}, 'Team A caption'),
      (${G.evidenceB}, ${G.visitB}, ${b!.id}, 'PHOTO', 'monitor-b.png', 'image/png', 2048, ${'d'.repeat(64)}, ${'evidence/' + id(422)}, 'Team B secret caption')`;
  } finally {
    await sql.end();
  }
}

async function cleanup() {
  const sql = testSql();
  try {
    await sql`DELETE FROM evidence`;
    await sql`DELETE FROM field_visits`;
    await sql`DELETE FROM communities`;
    await sql`DELETE FROM project_status_history WHERE project_id IN (${IDS.projectA}, ${IDS.projectB})`;
    await sql`UPDATE projects SET status = 'APPROVED', feedback = NULL, started_at = NULL, completed_at = NULL WHERE id IN (${IDS.projectA}, ${IDS.projectB})`;
  } finally {
    await sql.end();
  }
}

test.beforeEach(async () => { await resetAccountState(); await arrange(); });
test.afterAll(async () => { await cleanup(); });

test.describe('faculty monitoring', () => {
  test('52. assigned faculty sees one coherent view of the team and reviews from it', async ({ page }) => {
    await signIn(page, USERS.faculty1.email, '/faculty/dashboard');
    await page.goto(`/faculty/teams/${IDS.teamA}`);

    await expect(page.getByRole('heading', { name: 'Team A' })).toBeVisible();
    await expect(page.getByTestId('attention-item').filter({ hasText: 'waiting for review' }).first()).toBeVisible();
    await expect(page.getByTestId('recent-activity')).toContainText('Field visit recorded: Monitoring visit A');
    await page.getByRole('tab', { name: 'Project', exact: true }).click();
    // project, community, team and assignment
    await expect(page.getByText('Project A').first()).toBeVisible();
    await expect(page.getByTestId('monitoring-community')).toContainText('Community A');
    await page.getByRole('tab', { name: 'Roster', exact: true }).click();
    await expect(page.getByTestId('team-members')).toContainText('Student A');
    await expect(page.getByTestId('assigned-faculty')).not.toContainText('None');
    // field work + evidence metadata (read-only)
    await page.getByRole('tab', { name: 'Field visits', exact: true }).click();
    const visit = page.getByTestId('faculty-visit');
    await visit.getByText(/Evidence \(/).click();
    await expect(visit).toHaveCount(1);
    await expect(visit).toContainText('Monitoring visit A');
    await expect(visit).toContainText('monitor-a.png');
    await expect(visit).toContainText('Team A caption');
    await expect(page.getByRole('button', { name: /^Delete / })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Weekly progress', exact: true }).click();
    // weekly progress
    const row = page.getByTestId('weekly-row').filter({ hasText: 'Monitoring summary A' });
    await expect(row).toHaveAttribute('data-progress', 'SUBMITTED');

    // The existing review workflow, reached from the monitoring view.
    await row.getByRole('button', { name: 'Review', exact: true }).click();
    await page.getByLabel('Remarks').fill('Monitoring review');
    await page.getByRole('button', { name: 'Submit Review' }).click();
    await expect(row).toHaveAttribute('data-progress', 'REVIEWED');
    await expect(row).toContainText('Monitoring review');
    await expect(page.getByTestId('attention-item').filter({ hasText: 'waiting for review' })).toHaveCount(0);

    // Nothing of the other team leaks into the page.
    for (const secret of ['Project B', 'Community B', 'Monitoring visit B', 'Team B secret caption', 'Monitoring summary B secret']) {
      await expect(page.getByText(secret)).toHaveCount(0);
    }
  });

  test('53. faculty is denied an unassigned team in the UI and the API, and a malformed id is a clean 400', async ({ page }) => {
    await signIn(page, USERS.faculty1.email, '/faculty/dashboard');
    await page.goto(`/faculty/teams/${IDS.teamB}`);
    await expect(page.getByText('Access denied')).toBeVisible();
    await expect(page.getByText('Forbidden')).toBeVisible();
    for (const secret of ['Project B', 'Community B', 'Monitoring visit B', 'Team B secret caption']) {
      await expect(page.getByText(secret)).toHaveCount(0);
    }
    expect((await apiFetch(page, `/api/teams/${IDS.teamB}/monitoring`)).status).toBe(403);
    expect((await apiFetch(page, `/api/teams/${id(999)}/monitoring`)).status).toBe(403); // missing looks like unassigned
    expect((await apiFetch(page, '/api/teams/not-a-uuid/monitoring')).status).toBe(400);
    // guessed visit / evidence ids of the other team stay closed too
    expect((await apiFetch(page, `/api/field-visits/${G.visitB}`)).status).toBe(403);
    expect((await apiFetch(page, `/api/evidence/${G.evidenceB}/file`)).status).toBe(403);
  });

  test('54. a student cannot use the monitoring endpoint or page, not even for their own team', async ({ page }) => {
    await signIn(page, USERS.studentA.email, '/student/dashboard');
    expect((await apiFetch(page, `/api/teams/${IDS.teamA}/monitoring`)).status).toBe(403);
    expect((await apiFetch(page, `/api/teams/${IDS.teamB}/monitoring`)).status).toBe(403);
    await page.goto(`/faculty/teams/${IDS.teamA}`);
    await expect(page.getByTestId('faculty-visit')).toHaveCount(0);
    await expect(page.getByText('Monitoring visit A')).toHaveCount(0);
    await expect(page.getByTestId('attention-panel')).toHaveCount(0);
  });
});
