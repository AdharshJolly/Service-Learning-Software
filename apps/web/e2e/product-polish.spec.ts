import { test, expect } from '@playwright/test';
import { APP, IDS, USERS, resetAccountState, startProjects, testSql, uiLogin } from './support/fixtures';

/**
 * M11 product polish: automatic project weeks on the progress page (a 17-day-old project has weeks 1-3, the
 * first two overdue), the team badge following its cycle, and inline (not alert()) errors for cycle creation.
 */
async function arrange() {
  const sql = testSql();
  try {
    await startProjects(sql, 17);
    await sql`DELETE FROM faculty_reviews WHERE weekly_update_id IN (SELECT id FROM weekly_updates WHERE team_id = ${IDS.teamA})`;
    await sql`DELETE FROM weekly_updates WHERE team_id = ${IDS.teamA}`;
  } finally {
    await sql.end();
  }
}

async function restore() {
  const sql = testSql();
  try {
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

test.describe('product polish', () => {
  test.beforeEach(async () => { await resetAccountState(); await arrange(); });
  test.afterEach(restore);

  test('student dashboard links to the earliest outstanding weekly update', async ({ page }) => {
    await uiLogin(page, USERS.studentA.email);
    const due = page.getByRole('region', { name: 'Weekly milestone' });
    await expect(due.getByText('Late', { exact: true })).toBeVisible();
    await due.getByRole('link', { name: 'Submit Week 1 report' }).click();
    await expect(page).toHaveURL(/\/student\/progress#week-1$/);
    await expect(page.getByTestId('week-report-1').locator('summary')).toBeFocused();
    await expect(page.getByTestId('week-report-1').getByLabel('Summary of progress')).toBeVisible();
    await expect(page.getByTestId('week-report-3').getByLabel('Summary of progress')).toBeHidden();
  });

  test('progress page shows one report per week, newest first', async ({ page }) => {
    await uiLogin(page, USERS.studentA.email);
    await page.waitForURL(/\/student\/dashboard/);
    await page.goto(`${APP}/student/progress`);

    const reports = page.locator('[data-testid^="week-report-"]');
    await expect(reports).toHaveCount(3);
    await expect(reports.nth(0)).toHaveAttribute('data-testid', 'week-report-3');
    await expect(reports.nth(1)).toHaveAttribute('data-testid', 'week-report-2');
    await expect(reports.nth(2)).toHaveAttribute('data-testid', 'week-report-1');
    await expect(page.getByTestId('week-count')).toBeVisible();

    // Saving one week leaves the others untouched.
    const newer = page.getByTestId('week-report-3');
    await newer.getByLabel('Summary of Progress').fill('Newer week summary');
    await newer.getByLabel('Work Completed').fill('Newer work');
    await newer.getByLabel('Next Steps').fill('Newer next');
    const saved = page.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().includes('/weekly-updates')
    );
    await newer.getByRole('button', { name: 'Save Draft' }).click();
    expect((await saved).ok()).toBe(true);
    await expect(newer.getByLabel('Summary of Progress')).toHaveValue('Newer week summary');
    const older = page.getByTestId('week-report-2');
    await older.locator('summary').click();
    await expect(older.getByLabel('Summary of Progress')).toHaveValue('');
  });

  test('a student can open a revision and find validation errors at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    const sql = testSql();
    try {
      await sql`INSERT INTO weekly_updates
        (team_id, week_number, summary, work_completed, next_steps, status, submitted_at)
        VALUES (${IDS.teamA}, 1, 'A summary to revise', 'Work completed', 'Next steps', 'NEEDS_REVISION', now())`;
      await sql`INSERT INTO faculty_reviews (weekly_update_id, faculty_id, remarks, created_at)
        SELECT u.id, f.id, review.remarks, review.created_at
        FROM weekly_updates u CROSS JOIN faculty_profiles f
        CROSS JOIN (VALUES ('First revision instructions', now() - interval '1 day'),
                            ('Latest revision instructions', now())) review(remarks, created_at)
        WHERE u.team_id = ${IDS.teamA} AND u.week_number = 1 AND f.user_id = ${USERS.faculty1.id}`;
    } finally {
      await sql.end();
    }
    await uiLogin(page, USERS.studentA.email);
    await page.getByRole('link', { name: 'Revise Week 1 report' }).click();
    const report = page.getByTestId('week-report-1');
    const summary = report.getByLabel('Summary of progress');
    await expect(summary).toHaveValue('A summary to revise');
    await expect(report.getByText('Latest revision instructions')).toBeVisible();
    await expect(report.getByText('First revision instructions')).toBeHidden();
    await report.getByText('Earlier feedback').click();
    await expect(report.getByText('First revision instructions')).toBeVisible();
    await summary.clear();
    await report.getByRole('button', { name: 'Submit for review' }).click();
    await expect(summary).toBeFocused();
    await expect(summary).toHaveAttribute('aria-invalid', 'true');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });

  test('partial weekly drafts can be restored and saved', async ({ page }) => {
    await uiLogin(page, USERS.studentA.email);
    await page.waitForURL(/student\/dashboard/);
    await page.goto(`${APP}/student/progress`);
    const report = page.getByTestId('week-report-3');
    const summary = report.getByLabel('Summary of progress');
    await summary.fill('Unfinished progress');
    await page.reload();
    await expect(summary).toHaveValue('Unfinished progress');
    await report.getByRole('button', { name: 'Save draft' }).click();
    await expect(report.getByText('Draft saved.')).toBeVisible();
    await page.reload();
    await expect(summary).toHaveValue('Unfinished progress');
    await expect(report.getByLabel('Work completed')).toHaveValue('');
  });

  test('bulk setup flags incomplete rows and requires preview', async ({ page }) => {
    await uiLogin(page, USERS.admin.email);
    await page.waitForURL(/admin\/dashboard/);
    await page.goto(`${APP}/admin/teams/create`);
    const create = page.getByRole('button', { name: 'Create teams' });
    await expect(create).toBeDisabled();
    await page.getByLabel('Row 1 Team', { exact: true }).fill('New team');
    await expect(page.getByText(/Add a team and register number in rows 1/)).toBeVisible();
    await expect(page.getByLabel('Row 1 Register no')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('button', { name: 'Preview' })).toBeDisabled();
  });

  test('a project that has not started shows no weeks', async ({ page }) => {
    const sql = testSql();
    try {
      await sql`UPDATE projects SET status = 'APPROVED', started_at = NULL, completed_at = NULL WHERE id = ${IDS.projectA}`;
    } finally {
      await sql.end();
    }
    await uiLogin(page, USERS.studentA.email);
    await page.waitForURL(/\/student\/dashboard/);
    await page.goto(`${APP}/student/progress`);

    await expect(page.getByText("Your project hasn't started yet")).toBeVisible();
    await expect(page.locator('[data-testid^="week-report-"]')).toHaveCount(0);
  });

  test('admin team rows show the status of their cycle', async ({ page }) => {
    await uiLogin(page, USERS.admin.email);
    await page.waitForURL(/\/admin\/dashboard/);
    await page.goto(`${APP}/admin/dashboard`);

    const sql = testSql();
    let status: string;
    try {
      [{ status }] = await sql`SELECT status FROM service_learning_cycles WHERE id = ${IDS.cycle}`;
    } finally {
      await sql.end();
    }
    const badges = page.getByTestId('team-cycle-status');
    await expect(badges.first()).toBeVisible();
    await expect(badges.first()).toContainText(new RegExp(status, 'i'));
  });

  test('admin filters remain available after reload and browser back', async ({ page }) => {
    await uiLogin(page, USERS.admin.email);
    await page.waitForURL(/admin\/dashboard/);
    await page.goto(`${APP}/admin/teams`);
    await page.getByRole('searchbox', { name: 'Search teams' }).fill('Team A');
    await page.getByRole('combobox', { name: 'Rows per page' }).selectOption('10');
    await expect(page).toHaveURL(/q=Team\+A.*pageSize=10/);
    await page.getByRole('link', { name: 'Team A', exact: true }).click();
    await expect(page).toHaveURL(`${APP}/admin/teams/${IDS.teamA}`);
    await page.goBack();
    await expect(page).toHaveURL(/q=Team\+A.*pageSize=10/);
    await expect(page.getByRole('searchbox', { name: 'Search teams' })).toHaveValue('Team A');
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Rows per page' })).toHaveValue('10');

    await page.goto(`${APP}/admin/users?role=FACULTY&pageSize=10`);
    await expect(page.getByRole('combobox', { name: 'Filter by role' })).toHaveValue('FACULTY');
    await page.getByRole('combobox', { name: 'Filter by status' }).selectOption('ACTIVE');
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Filter by status' })).toHaveValue('ACTIVE');
  });

  test('a rejected cycle shows an inline error and no dialog', async ({ page }) => {
    let dialogs = 0;
    page.on('dialog', async d => { dialogs += 1; await d.dismiss(); });
    await uiLogin(page, USERS.admin.email);
    await page.waitForURL(/\/admin\/dashboard/);
    await page.goto(`${APP}/admin/dashboard`);

    await page.getByRole('button', { name: 'New cycle' }).click();
    const form = page.getByTestId('cycle-form');
    await form.getByPlaceholder('e.g. Fall 2026').fill('M11 Bad Cycle');
    await form.getByPlaceholder('e.g. 2026-2027').fill('2030-2031');
    await form.getByPlaceholder('Department of Computer Science').fill('Dept');
    await form.getByRole('button', { name: 'Create Cycle' }).click();

    await expect(form.getByRole('alert')).toBeVisible();
    expect(dialogs).toBe(0);
    const sql = testSql();
    try {
      expect(await sql`SELECT 1 FROM service_learning_cycles WHERE name = 'M11 Bad Cycle'`).toHaveLength(0);
    } finally {
      await sql.end();
    }
  });
});
