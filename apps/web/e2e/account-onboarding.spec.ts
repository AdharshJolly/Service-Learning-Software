import { test, expect } from '@playwright/test';
import { APP, IDS, USERS, apiFetch, apiLogin, resetAccountState } from './support/fixtures';

/**
 * Part B: bulk setup creates a team and invites its students; a student follows the invite link, sets a password and
 * lands on their dashboard. The invite link comes from the API response (the log mailer), not from an inbox.
 */
const stamp = Date.now();
const TEAM = `E2E Onboarding ${stamp}`;
const student = (n: number) => ({ registerNumber: `E2E-${n}-${stamp}`, name: `Onboard ${n}`, email: `onboard${n}-${stamp}@e2e.test` });
const NEW_PASSWORD = `Onboard-${stamp}-Pw!`;

// The created team and users stay: audit_events is append-only and references them. Names are unique per run, the
// team has no faculty (so no faculty view changes), and the test database is re-seeded before every Playwright run.
test.beforeEach(async () => { await resetAccountState(); });

test('bulk setup invites a student who sets a password and reaches the dashboard', async ({ page }) => {
  const csrf = await apiLogin(page, USERS.admin.email);
  const res = await apiFetch(page, '/api/admin/teams/bulk?dryRun=false', {
    method: 'POST',
    csrf,
    body: { cycleId: IDS.cycle, faculty: { email: `onboard-fac-${stamp}@e2e.test`, name: 'Onboard Faculty' }, group: { className: '3BCA A', name: `Onboard ${stamp}` }, teams: [{ name: TEAM, students: [student(1), student(2)] }] },
  });
  expect(res.status).toBe(200);
  const rows = res.body.teams[0].rows as { status: string; invite?: { link: string } }[];
  expect(rows.map((r) => r.status)).toEqual(['CREATED_USER', 'CREATED_USER']);
  const link = rows[0].invite?.link ?? '';
  expect(link).toContain('/accept-invite?token=');

  // The student is a different person: start clean, then follow the link.
  await page.context().clearCookies();
  const url = new URL(link);
  await page.goto(`${url.pathname}${url.search}`);
  await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('Confirm password', { exact: true }).fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Set password and sign in' }).click();
  await expect(page).toHaveURL(`${APP}/student/dashboard`);

  // The token is single use, and the new password works for a fresh login.
  await page.context().clearCookies();
  await page.goto(`${url.pathname}${url.search}`);
  const reuse = await apiFetch(page, '/api/auth/accept-invite', { method: 'POST', body: { token: url.searchParams.get('token'), password: NEW_PASSWORD } });
  expect(reuse.status).toBeGreaterThanOrEqual(400);
  await apiLogin(page, student(1).email, NEW_PASSWORD);
});
