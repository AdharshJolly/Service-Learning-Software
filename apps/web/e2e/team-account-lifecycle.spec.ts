import { test, expect, type Page } from '@playwright/test';
import { IDS, PASSWORD, USERS, resetAccountState, startProjects, testSql, uiLogin } from './support/fixtures';

/**
 * Team archive / restore / delete and account delete, through the admin UI (ADR 26).
 * Throwaway rows are created with SQL and removed again; the shared fixtures are left as found.
 */
const EMPTY_TEAM = 'E2E Empty Team';
const THROWAWAY_EMAIL = 'e2e-throwaway@e2e.test';

async function cleanup() {
  const sql = testSql();
  try {
    await sql`DELETE FROM teams WHERE name = ${EMPTY_TEAM}`;
    await sql`DELETE FROM users WHERE email = ${THROWAWAY_EMAIL}`;
    await sql`UPDATE projects SET status = 'APPROVED', started_at = NULL, completed_at = NULL WHERE id IN (${IDS.projectA}, ${IDS.projectB})`;
    await sql`UPDATE teams SET archived_at = NULL, archived_by = NULL WHERE id IN (${IDS.teamA}, ${IDS.teamB})`;
  } finally {
    await sql.end();
  }
}

async function seedEmptyTeam(): Promise<string> {
  const sql = testSql();
  try {
    const [t] = await sql<{ id: string }[]>`INSERT INTO teams (cycle_id, name) VALUES (${IDS.cycle}, ${EMPTY_TEAM}) RETURNING id`;
    return t!.id;
  } finally {
    await sql.end();
  }
}

async function teamRow(id: string) {
  const sql = testSql();
  try {
    const rows = await sql<{ archived_at: Date | null }[]>`SELECT archived_at FROM teams WHERE id = ${id}`;
    return rows[0] ?? null;
  } finally {
    await sql.end();
  }
}

async function loginAdmin(page: Page) {
  await uiLogin(page, USERS.admin.email);
  await page.waitForURL(/\/admin\//);
}

test.beforeEach(async () => { await resetAccountState(); await cleanup(); });
test.afterAll(async () => { await cleanup(); });

test('admin archives, filters, restores and deletes an empty team', async ({ page }) => {
  const id = await seedEmptyTeam();
  await loginAdmin(page);

  await page.goto(`/admin/teams/${id}`);
  await page.getByRole('button', { name: 'Archive team' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive team' }).click();
  await expect(page.getByText('Team archived.')).toBeVisible();
  await expect(page.getByText('This team is archived.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add existing student' }).first()).toBeDisabled();
  expect((await teamRow(id))?.archived_at).not.toBeNull();

  // Hidden by default, visible under the archive filter.
  await page.goto('/admin/teams');
  await expect(page.getByRole('link', { name: 'Team A', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: EMPTY_TEAM })).toHaveCount(0);
  await page.getByLabel('Filter by archive state').selectOption('only');
  await expect(page.getByRole('link', { name: EMPTY_TEAM })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Team A', exact: true })).toHaveCount(0);
  await expect(page.getByText('Archived', { exact: true }).first()).toBeVisible();

  // Restore returns it to the default list.
  await page.getByRole('link', { name: EMPTY_TEAM }).click();
  await page.getByRole('button', { name: 'Restore team' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Restore team' }).click();
  await expect(page.getByText('This team is archived.')).toHaveCount(0);
  expect((await teamRow(id))?.archived_at).toBeNull();
  await page.goto('/admin/teams');
  await expect(page.getByRole('link', { name: EMPTY_TEAM })).toBeVisible();

  // Delete the empty team: leaves for the list and the row is gone.
  await page.getByRole('link', { name: EMPTY_TEAM }).click();
  await page.getByRole('button', { name: 'Delete team' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete team' }).click();
  await expect(page).toHaveURL(/\/admin\/teams$/);
  expect(await teamRow(id)).toBeNull();
});

test('an archived team is hidden from the faculty overview and refuses roster changes', async ({ page }) => {
  const id = await seedEmptyTeam();
  const sql = testSql();
  try { await sql`UPDATE teams SET archived_at = now() WHERE id = ${id}`; } finally { await sql.end(); }
  await loginAdmin(page);
  // Show the team while active first, so the absence check below proves something.
  const sqlActive = testSql();
  try { await sqlActive`UPDATE teams SET archived_at = NULL WHERE id = ${id}`; } finally { await sqlActive.end(); }
  await page.goto('/admin/dashboard');
  await expect(page.getByRole('heading', { name: 'Recent teams' })).toBeVisible();
  await expect(page.getByText(EMPTY_TEAM)).toBeVisible();
  const sqlArchive = testSql();
  try { await sqlArchive`UPDATE teams SET archived_at = now() WHERE id = ${id}`; } finally { await sqlArchive.end(); }
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Recent teams' })).toBeVisible();
  await expect(page.getByText(EMPTY_TEAM)).toHaveCount(0);
  await page.goto(`/admin/teams/${id}`);
  await expect(page.getByRole('button', { name: 'Create new student' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save details' })).toBeDisabled();
});

test('a team with history cannot be deleted, and one with a project in progress cannot be archived', async ({ page }) => {
  await loginAdmin(page);

  // Team A has a weekly update: delete is refused and the team stays.
  await page.goto(`/admin/teams/${IDS.teamA}`);
  await page.getByRole('button', { name: 'Delete team' }).click();
  const dlg = page.getByRole('dialog');
  const refused = page.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().endsWith(`/api/teams/${IDS.teamA}`));
  await dlg.getByRole('button', { name: 'Delete team' }).click();
  expect((await refused).status()).toBe(409);
  await expect(dlg).toContainText(/archive/i);
  expect(await teamRow(IDS.teamA)).not.toBeNull();
  await page.keyboard.press('Escape');

  // Project in progress: archive is refused.
  const sql = testSql();
  try { await startProjects(sql); } finally { await sql.end(); }
  await page.goto(`/admin/teams/${IDS.teamA}`);
  await page.getByRole('button', { name: 'Archive team' }).click();
  const archiveRefused = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/api/teams/${IDS.teamA}/archive`));
  await page.getByRole('dialog').getByRole('button', { name: 'Archive team' }).click();
  expect((await archiveRefused).status()).toBe(409);
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  expect((await teamRow(IDS.teamA))?.archived_at).toBeNull();
});

test('admin deletes an account with no history; accounts with history and self are refused', async ({ page }) => {
  const sql = testSql();
  try {
    const [u] = await sql<{ id: string }[]>`INSERT INTO users (email, password_hash, role) SELECT ${THROWAWAY_EMAIL}, password_hash, 'STUDENT' FROM users WHERE id = ${USERS.spare.id} RETURNING id`;
    await sql`INSERT INTO student_profiles (user_id, roll_number, name, section) VALUES (${u!.id}, 'E2E-THROWAWAY', 'E2E Throwaway', '3BCA A')`;
  } finally {
    await sql.end();
  }
  await loginAdmin(page);
  await page.goto('/admin/users');
  const search = page.getByLabel('Search accounts');
  const userCount = async (email: string) => {
    const s = testSql();
    try { return (await s`SELECT 1 FROM users WHERE email = ${email}`).length; } finally { await s.end(); }
  };

  // Success.
  await search.fill(THROWAWAY_EMAIL);
  const row = page.getByTestId(`user-row-${THROWAWAY_EMAIL}`);
  await row.getByRole('button', { name: /^Delete/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete account' }).click();
  await expect(page.getByText(`${THROWAWAY_EMAIL} was deleted.`)).toBeVisible();
  expect(await userCount(THROWAWAY_EMAIL)).toBe(0);

  // Student A has a weekly update: refused, account kept.
  await search.fill(USERS.studentA.email);
  await page.getByTestId(`user-row-${USERS.studentA.email}`).getByRole('button', { name: /^Delete/ }).click();
  const studentRefused = page.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().includes('/api/users/'));
  await page.getByRole('dialog').getByRole('button', { name: 'Delete account' }).click();
  expect((await studentRefused).status()).toBe(409);
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  expect(await userCount(USERS.studentA.email)).toBe(1);
  await page.keyboard.press('Escape');

  // Self delete is refused.
  await search.fill(USERS.admin.email);
  await page.getByTestId(`user-row-${USERS.admin.email}`).getByRole('button', { name: /^Delete/ }).click();
  const selfRefused = page.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().includes('/api/users/'));
  await page.getByRole('dialog').getByRole('button', { name: 'Delete account' }).click();
  expect((await selfRefused).status()).toBeGreaterThanOrEqual(400);
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  expect(await userCount(USERS.admin.email)).toBe(1);
});

void PASSWORD;
