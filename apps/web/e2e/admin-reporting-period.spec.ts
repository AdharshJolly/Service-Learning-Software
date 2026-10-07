import { test, expect } from '@playwright/test';
import { APP, IDS, USERS, resetAccountState, testSql, uiLogin } from './support/fixtures';

/**
 * Admin opens a reporting period from the dashboard (POST /api/reporting-periods). Without this form a cycle created in the
 * UI had no way to receive weekly updates, so the student progress page stayed on "No Open Reporting Periods".
 */
const WEEK = 'UI-OPEN-1';

async function cleanup() {
  const sql = testSql();
  try {
    await sql`DELETE FROM reporting_periods WHERE week_number = ${WEEK}`;
  } finally {
    await sql.end();
  }
}

test.describe('admin reporting periods', () => {
  test.beforeEach(async () => { await resetAccountState(); await cleanup(); });
  test.afterEach(cleanup);

  test('an admin can open a period for a cycle from the dashboard', async ({ page }) => {
    await uiLogin(page, USERS.admin.email);
    await page.waitForURL(/\/admin\/dashboard/);
    await page.goto(`${APP}/admin/dashboard`);

    const form = page.getByTestId('reporting-period-form');
    await form.getByLabel('Cycle').selectOption(IDS.cycle);
    await form.getByLabel('Week').fill(WEEK);
    await form.getByLabel('Start Date').fill('2030-01-01');
    await form.getByLabel('End Date').fill('2030-01-07');
    await form.getByRole('button', { name: 'Open Period' }).click();

    await expect(form.getByRole('status')).toContainText(`Week ${WEEK} is now open.`);
    const sql = testSql();
    try {
      const rows = await sql`SELECT status, cycle_id FROM reporting_periods WHERE week_number = ${WEEK}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 'OPEN', cycle_id: IDS.cycle });
    } finally {
      await sql.end();
    }
  });

  test('an end date before the start date is rejected with a visible error', async ({ page }) => {
    await uiLogin(page, USERS.admin.email);
    await page.waitForURL(/\/admin\/dashboard/);
    await page.goto(`${APP}/admin/dashboard`);

    const form = page.getByTestId('reporting-period-form');
    await form.getByLabel('Cycle').selectOption(IDS.cycle);
    await form.getByLabel('Week').fill(WEEK);
    await form.getByLabel('Start Date').fill('2030-01-07');
    await form.getByLabel('End Date').fill('2030-01-01');
    await form.getByRole('button', { name: 'Open Period' }).click();

    await expect(form.getByRole('alert')).toBeVisible();
    const sql = testSql();
    try {
      expect(await sql`SELECT 1 FROM reporting_periods WHERE week_number = ${WEEK}`).toHaveLength(0);
    } finally {
      await sql.end();
    }
  });
});
