import { test, expect } from '@playwright/test';
import { APP, IDS, USERS, resetAccountState, testSql, uiLogin } from './support/fixtures';

/**
 * Part B: a supervising faculty member asks for a student to move; the admin approves with a note; the move happens
 * and is audited. Student A starts in Team A (faculty1) and is put back afterwards.
 */
async function restore() {
  const sql = testSql();
  try {
    await sql`DELETE FROM team_change_requests`;
    await sql`DELETE FROM team_members WHERE student_id = (SELECT id FROM student_profiles WHERE user_id = ${USERS.studentA.id})`;
    await sql`INSERT INTO team_members (team_id, student_id) SELECT ${IDS.teamA}, id FROM student_profiles WHERE user_id = ${USERS.studentA.id}`;
    await sql`INSERT INTO faculty_assignments (team_id, faculty_id) SELECT ${IDS.teamA}, id FROM faculty_profiles WHERE user_id = ${USERS.faculty1.id} ON CONFLICT DO NOTHING`;
  } finally {
    await sql.end();
  }
}

test.beforeEach(async () => { await resetAccountState(); await restore(); });
test.afterAll(async () => { await restore(); });

test('faculty request, admin approves with a note, student moves', async ({ page }) => {
  await uiLogin(page, USERS.faculty1.email);
  await expect(page).toHaveURL(`${APP}/faculty/dashboard`);
  await page.goto(`/faculty/teams/${IDS.teamA}#team-roster`);

  await page.getByRole('button', { name: 'Request team change for Student A' }).click();
  const panel = page.getByTestId('change-requests');
  const dialog = page.getByRole('dialog', { name: 'Request a move' });
  await dialog.getByLabel('Move to').selectOption(IDS.teamB);
  await dialog.getByLabel('Reason').fill('Better fit for the field site');
  await dialog.getByRole('button', { name: 'Send request' }).click();
  await expect(panel.getByTestId('my-requests')).toContainText('Student A: Team A to Team B');
  await expect(panel.getByTestId('my-requests')).toContainText('Pending');

  await page.context().clearCookies();
  await uiLogin(page, USERS.admin.email);
  await page.waitForURL(/\/admin\//);
  await page.goto('/admin/team-requests');
  await page.getByLabel('Note to faculty for Student A (optional)').fill('Moved for lab timing');
  await page.getByRole('button', { name: 'Approve and move Student A' }).click();
  await expect(page.getByRole('button', { name: 'Approve and move Student A' })).toHaveCount(0);

  const sql = testSql();
  try {
    const [member] = await sql<{ team_id: string }[]>`SELECT team_id FROM team_members WHERE student_id = (SELECT id FROM student_profiles WHERE user_id = ${USERS.studentA.id})`;
    expect(member.team_id).toBe(IDS.teamB);
    const [request] = await sql<{ status: string; decision_note: string }[]>`SELECT status, decision_note FROM team_change_requests`;
    expect(request).toEqual({ status: 'APPROVED', decision_note: 'Moved for lab timing' });
    const audits = await sql<{ action: string }[]>`SELECT action FROM audit_events WHERE target_user_id = ${USERS.studentA.id} AND action IN ('TEAM_MEMBER_MOVED', 'TEAM_CHANGE_APPROVED')`;
    expect(audits.map((a) => a.action)).toContain('TEAM_MEMBER_MOVED');
  } finally {
    await sql.end();
  }

  // The faculty member sees the decision and the note.
  await page.context().clearCookies();
  await uiLogin(page, USERS.faculty1.email);
  await expect(page).toHaveURL(`${APP}/faculty/dashboard`);
  await page.goto(`/faculty/teams/${IDS.teamA}#team-roster`);
  const mine = page.getByTestId('my-requests');
  await expect(mine).toContainText('Approved');
  await expect(mine).toContainText('Admin note: Moved for lab timing');
});
