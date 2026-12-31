import { test, expect } from '@playwright/test';
import { APP, IDS, USERS, resetAccountState, testSql, uiLogin } from './support/fixtures';

const TEAM_NAME = 'E2E Default Cycle Team';

async function removeTeam() {
  const sql = testSql();
  try {
    await sql`DELETE FROM teams WHERE name = ${TEAM_NAME}`;
  } finally {
    await sql.end();
  }
}

test.beforeEach(async () => {
  await resetAccountState();
  await removeTeam();
});
test.afterEach(removeTeam);

test('an admin creates a team with the displayed default cycle', async ({ page }) => {
  await uiLogin(page, USERS.admin.email);
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
  await page.goto(`${APP}/admin/teams/new`);
  const cycle = page.getByLabel('Service learning cycle');
  await expect(cycle.locator('option:checked')).toContainText('Current cycle (');
  await page.getByLabel('Team name').fill(TEAM_NAME);
  await page.getByRole('button', { name: 'Create team' }).click();
  await expect(page).toHaveURL(/\/admin\/teams\/[0-9a-f-]{36}$/);

  const sql = testSql();
  try {
    const [team] = await sql`SELECT cycle_id FROM teams WHERE name = ${TEAM_NAME}`;
    expect(team?.cycle_id).toBe(IDS.cycle);
  } finally {
    await sql.end();
  }
});
