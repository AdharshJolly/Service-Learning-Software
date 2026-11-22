import { pickRange } from './support/date-range';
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

    await page.getByRole('button', { name: 'Open reporting period' }).click();
    const form = page.getByTestId('reporting-period-form');
    await form.getByLabel('Cycle').selectOption(IDS.cycle);
    await form.getByLabel('Week').fill(WEEK);
    await pickRange(page, form, 'Period dates', 8, 14);
    await expect(form.getByLabel('Period dates')).toContainText(' to ');
    await form.getByRole('button', { name: 'Open Period' }).click();

    await expect(page.getByRole('status')).toContainText(`Week ${WEEK} is now open.`);
    const sql = testSql();
    try {
      const rows = await sql`SELECT status, cycle_id FROM reporting_periods WHERE week_number = ${WEEK}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 'OPEN', cycle_id: IDS.cycle });
    } finally {
      await sql.end();
    }
  });

  test('clicking the later day first still yields an ordered range', async ({ page }) => {
    await uiLogin(page, USERS.admin.email);
    await page.waitForURL(/\/admin\/dashboard/);
    await page.goto(`${APP}/admin/dashboard`);

    await page.getByRole('button', { name: 'Open reporting period' }).click();
    const form = page.getByTestId('reporting-period-form');
    await pickRange(page, form, 'Period dates', 20, 12);
    const shown = (await form.getByLabel('Period dates').innerText()).split(' to ');
    expect(shown).toHaveLength(2);
    expect(new Date(`${shown[0]} UTC`).getTime()).toBeLessThan(new Date(`${shown[1]} UTC`).getTime());
  });

  test('submitting without a complete date range shows a visible error and saves nothing', async ({ page }) => {
    await uiLogin(page, USERS.admin.email);
    await page.waitForURL(/\/admin\/dashboard/);
    await page.goto(`${APP}/admin/dashboard`);

    await page.getByRole('button', { name: 'Open reporting period' }).click();
    const form = page.getByTestId('reporting-period-form');
    await form.getByLabel('Cycle').selectOption(IDS.cycle);
    await form.getByLabel('Week').fill(WEEK);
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
