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
    await newer.getByRole('button', { name: 'Save Draft' }).click();
    await expect(newer.getByLabel('Summary of Progress')).toHaveValue('Newer week summary');
    await expect(page.getByTestId('period-report-M11-A').getByLabel('Summary of Progress')).toHaveValue('');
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

  test('a rejected cycle shows an inline error and no dialog', async ({ page }) => {
    let dialogs = 0;
    page.on('dialog', async d => { dialogs += 1; await d.dismiss(); });
    await uiLogin(page, USERS.admin.email);
    await page.waitForURL(/\/admin\/dashboard/);
    await page.goto(`${APP}/admin/dashboard`);

    const form = page.getByTestId('cycle-form');
    await form.getByPlaceholder('e.g. Fall 2026').fill('M11 Bad Cycle');
    await form.getByPlaceholder('e.g. 2026-2027').fill('2030-2031');
    await form.getByPlaceholder('Department of Computer Science').fill('Dept');
    await form.locator('input[name="startDate"]').fill('2030-02-01');
    await form.locator('input[name="endDate"]').fill('2030-01-01');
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
