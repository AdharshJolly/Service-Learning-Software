import { test, expect } from '@playwright/test';
import { APP, IDS, USERS, resetAccountState, testSql, uiLogin } from './support/fixtures';

/**
 * M11 product polish: several OPEN periods on the progress page, the team badge following its cycle, and inline
 * (not alert()) errors for cycle creation.
 */
const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const P = { older: id(151), newer: id(152) };

async function arrange() {
  const sql = testSql();
  try {
    await sql`DELETE FROM reporting_periods WHERE id IN (${P.older}, ${P.newer})`;
    await sql`UPDATE reporting_periods SET status = 'CLOSED' WHERE id = ${IDS.period}`;
    await sql`INSERT INTO reporting_periods (id, cycle_id, week_number, start_date, end_date, status)
      VALUES (${P.older}, ${IDS.cycle}, 'M11-A', now() - interval '14 days', now() - interval '7 days', 'OPEN'),
             (${P.newer}, ${IDS.cycle}, 'M11-B', now() - interval '7 days', now() + interval '7 days', 'OPEN')`;
  } finally {
    await sql.end();
  }
}

async function restore() {
  const sql = testSql();
  try {
    await sql`DELETE FROM faculty_reviews WHERE weekly_update_id IN (
      SELECT id FROM weekly_updates WHERE reporting_period_id IN (${P.older}, ${P.newer})
    )`;
    await sql`DELETE FROM weekly_updates WHERE reporting_period_id IN (${P.older}, ${P.newer})`;
    await sql`DELETE FROM reporting_periods WHERE id IN (${P.older}, ${P.newer})`;
    await sql`UPDATE reporting_periods SET status = 'OPEN' WHERE id = ${IDS.period}`;
  } finally {
    await sql.end();
  }
}

test.describe('product polish', () => {
  test.beforeEach(async () => { await resetAccountState(); await restore(); });
  test.afterEach(restore);

  test('student dashboard links to the earliest outstanding weekly update', async ({ page }) => {
    await arrange();
    await uiLogin(page, USERS.studentA.email);
    const due = page.getByRole('region', { name: 'Due next' });
    await expect(due.getByText(/Overdue · Still open/)).toBeVisible();
    await due.getByRole('link', { name: 'Submit Week M11-A update' }).click();
    await expect(page).toHaveURL(new RegExp(`/student/progress#period-${P.older}$`));
    await expect(page.getByTestId('period-report-M11-A').locator('summary')).toBeFocused();
    await expect(page.getByTestId('period-report-M11-A').getByLabel('Summary of progress')).toBeVisible();
    await expect(page.getByTestId('period-report-M11-B').getByLabel('Summary of progress')).toBeHidden();
  });

  test('progress page shows one report per open period, newest first', async ({ page }) => {
    await arrange();
    await uiLogin(page, USERS.studentA.email);
    await page.waitForURL(/\/student\/dashboard/);
    await page.goto(`${APP}/student/progress`);

    const reports = page.locator('[data-testid^="period-report-"]');
    await expect(reports).toHaveCount(2);
    await expect(reports.nth(0)).toHaveAttribute('data-testid', 'period-report-M11-B');
    await expect(reports.nth(1)).toHaveAttribute('data-testid', 'period-report-M11-A');
    await expect(page.getByTestId('multiple-open-periods')).toBeVisible();

    // Saving one period leaves the other untouched.
    const newer = page.getByTestId('period-report-M11-B');
    await newer.getByLabel('Summary of Progress').fill('Newer week summary');
    await newer.getByLabel('Work Completed').fill('Newer work');
    await newer.getByLabel('Next Steps').fill('Newer next');
    const saved = page.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().includes('/weekly-updates')
    );
    await newer.getByRole('button', { name: 'Save Draft' }).click();
    expect((await saved).ok()).toBe(true);
    await expect(newer.getByLabel('Summary of Progress')).toHaveValue('Newer week summary');
    const older = page.getByTestId('period-report-M11-A');
    await older.locator('summary').click();
    await expect(older.getByLabel('Summary of Progress')).toHaveValue('');
  });

  test('a student can open a revision and find validation errors at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await arrange();
    const sql = testSql();
    try {
      await sql`INSERT INTO weekly_updates
        (team_id, reporting_period_id, summary, work_completed, next_steps, status)
        VALUES (${IDS.teamA}, ${P.older}, 'A summary to revise', 'Work completed', 'Next steps', 'NEEDS_REVISION')`;
      await sql`INSERT INTO faculty_reviews (weekly_update_id, faculty_id, remarks, created_at)
        SELECT u.id, f.id, review.remarks, review.created_at
        FROM weekly_updates u CROSS JOIN faculty_profiles f
        CROSS JOIN (VALUES ('First revision instructions', now() - interval '1 day'),
                            ('Latest revision instructions', now())) review(remarks, created_at)
        WHERE u.reporting_period_id = ${P.older} AND f.user_id = ${USERS.faculty1.id}`;
    } finally {
      await sql.end();
    }
    await uiLogin(page, USERS.studentA.email);
    await page.getByRole('link', { name: 'Revise Week M11-A update' }).click();
    const report = page.getByTestId('period-report-M11-A');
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
    await arrange();
    await uiLogin(page, USERS.studentA.email);
    await page.waitForURL(/student\/dashboard/);
    await page.goto(`${APP}/student/progress`);
    const report = page.getByTestId('period-report-M11-B');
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

  test('a single open period shows no multiple-period note', async ({ page }) => {
    await arrange();
    const sql = testSql();
    try {
      await sql`UPDATE reporting_periods SET status = 'CLOSED' WHERE id = ${P.older}`;
    } finally {
      await sql.end();
    }
    await uiLogin(page, USERS.studentA.email);
    await page.waitForURL(/\/student\/dashboard/);
    await page.goto(`${APP}/student/progress`);

    await expect(page.locator('[data-testid^="period-report-"]')).toHaveCount(1);
    await expect(page.getByTestId('multiple-open-periods')).toHaveCount(0);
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
