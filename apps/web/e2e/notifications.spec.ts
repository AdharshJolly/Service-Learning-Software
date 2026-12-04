import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { APP, IDS, USERS, apiFetch, apiLogin, testSql } from './support/fixtures';

/**
 * Milestone K: real-time in-app notifications through the real UI, API and WebSocket.
 * Actors: studentA (acts), mate (studentA's teammate, "B" in the spec), faculty1 (assigned to team A), studentB (other team).
 */
const MATE = { id: '00000000-0000-4000-8000-000000000007', email: USERS.spare.email };

async function arrange() {
  const sql = testSql();
  try {
    await sql`TRUNCATE notifications, domain_events`;
    await sql`DELETE FROM team_members WHERE student_id IN (SELECT id FROM student_profiles WHERE user_id = ${MATE.id})`;
    const [p] = await sql`SELECT id FROM student_profiles WHERE user_id = ${MATE.id}`;
    await sql`INSERT INTO team_members (team_id, student_id) VALUES (${IDS.teamA}, ${p!.id})`;
    await sql`DELETE FROM sessions`;
    await sql`UPDATE users SET status = 'ACTIVE', role = 'STUDENT' WHERE id = ${MATE.id}`;
    await sql`DELETE FROM field_visits WHERE project_id IN (${IDS.projectA}, ${IDS.projectB})`;
    await sql`DELETE FROM communities WHERE project_id IN (${IDS.projectA}, ${IDS.projectB})`;
    await sql`INSERT INTO communities (project_id, name, location) VALUES (${IDS.projectA}, 'Community A', 'Village A'), (${IDS.projectB}, 'Community B', 'Village B')`;
    await sql`UPDATE projects SET status = 'IN_PROGRESS', feedback = NULL WHERE id IN (${IDS.projectA}, ${IDS.projectB})`;
    await sql`DELETE FROM faculty_reviews WHERE weekly_update_id IN (SELECT id FROM weekly_updates WHERE reporting_period_id = ${IDS.period})`;
    await sql`DELETE FROM weekly_updates WHERE reporting_period_id = ${IDS.period}`;
    await sql`UPDATE reporting_periods SET status = 'CLOSED' WHERE cycle_id = ${IDS.cycle} AND id <> ${IDS.period}`;
    await sql`UPDATE reporting_periods SET status = 'OPEN', start_date = now() - interval '1 day', end_date = now() + interval '6 days' WHERE id = ${IDS.period}`;
  } finally {
    await sql.end();
  }
}

async function cleanup() {
  const sql = testSql();
  try {
    await sql`TRUNCATE notifications, domain_events`;
    await sql`DELETE FROM team_members WHERE student_id IN (SELECT id FROM student_profiles WHERE user_id = ${MATE.id})`;
    await sql`DELETE FROM field_visits WHERE project_id IN (${IDS.projectA}, ${IDS.projectB})`;
    await sql`DELETE FROM sessions`;
    // arrange() clears the period's weekly updates; restore the seeded SUBMITTED ones other specs (RBAC) rely on.
    await sql`DELETE FROM faculty_reviews WHERE weekly_update_id IN (SELECT id FROM weekly_updates WHERE reporting_period_id = ${IDS.period})`;
    await sql`DELETE FROM weekly_updates WHERE reporting_period_id = ${IDS.period}`;
    await sql`INSERT INTO weekly_updates (id, team_id, reporting_period_id, submitted_by_id, summary, work_completed, next_steps, status, submitted_at)
      SELECT v.id, v.team_id, ${IDS.period}, sp.id, 'A summary', 'A work', 'A next', 'SUBMITTED', now()
      FROM (VALUES (${IDS.updateA}::uuid, ${IDS.teamA}::uuid, ${USERS.studentA.id}::uuid), (${IDS.updateB}::uuid, ${IDS.teamB}::uuid, ${USERS.studentB.id}::uuid)) AS v(id, team_id, user_id)
      JOIN student_profiles sp ON sp.user_id = v.user_id`;
  } finally {
    await sql.end();
  }
}

test.beforeEach(arrange);
test.afterAll(cleanup);

interface Actor { page: Page; csrf: string }

async function open(context: BrowserContext, email: string, landing = '/student/dashboard'): Promise<Actor> {
  const page = await context.newPage();
  const csrf = await apiLogin(page, email);
  await page.goto(landing);
  await expect(page.getByTestId('notification-bell')).toBeVisible();
  // Live socket connected and the initial inbox loaded before anything is triggered.
  await expect(page.getByTestId('notification-bell')).toBeEnabled();
  await page.waitForTimeout(500);
  return { page, csrf };
}

async function submitWeekly(a: Actor) {
  const res = await apiFetch(a.page, '/api/weekly-updates', {
    method: 'POST', csrf: a.csrf,
    body: { teamId: IDS.teamA, reportingPeriodId: IDS.period, summary: 'Live summary', workCompleted: 'work', nextSteps: 'next', action: 'SUBMIT' },
  });
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
}

async function recordVisit(a: Actor, title: string) {
  const res = await apiFetch(a.page, `/api/projects/${IDS.projectA}/field-visits`, {
    method: 'POST', csrf: a.csrf,
    body: { title, purpose: 'Rapid burst visit for notification queue', visitedAt: new Date(Date.now() - 3600_000).toISOString() },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

test.describe('real-time notifications', () => {
  test('1. a teammate gets a live badge and a toast naming the student who submitted', async ({ browser }) => {
    const a = await open(await browser.newContext(), USERS.studentA.email);
    const mate = await open(await browser.newContext(), MATE.email);
    await expect(mate.page.getByTestId('notification-badge')).toHaveCount(0);

    await submitWeekly(a);

    await expect(mate.page.getByTestId('notification-badge')).toHaveText('1');
    const toast = mate.page.getByTestId('toast');
    await expect(toast).toBeVisible();
    await expect(toast).toContainText('Student A');
    await expect(toast).toContainText('submitted');
  });

  test('2. the assigned faculty gets the same, with the team name; an unrelated student gets nothing', async ({ browser }) => {
    const a = await open(await browser.newContext(), USERS.studentA.email);
    const faculty = await open(await browser.newContext(), USERS.faculty1.email, '/faculty/dashboard');
    const other = await open(await browser.newContext(), USERS.studentB.email);

    await submitWeekly(a);

    await expect(faculty.page.getByTestId('notification-badge')).toHaveText('1');
    await expect(faculty.page.getByTestId('toast')).toContainText('Student A');
    await expect(faculty.page.getByTestId('toast')).toContainText('(');
    await other.page.waitForTimeout(1000);
    await expect(other.page.getByTestId('notification-badge')).toHaveCount(0);
    await expect(other.page.getByTestId('toast')).toHaveCount(0);
  });

  test('3. the acting student is never notified of their own action', async ({ browser }) => {
    const a = await open(await browser.newContext(), USERS.studentA.email);
    const mate = await open(await browser.newContext(), MATE.email);

    await submitWeekly(a);
    await expect(mate.page.getByTestId('notification-badge')).toHaveText('1'); // delivery finished

    await expect(a.page.getByTestId('notification-badge')).toHaveCount(0);
    await expect(a.page.getByTestId('toast')).toHaveCount(0);
    await a.page.getByTestId('notification-bell').click();
    await expect(a.page.getByTestId('notification-empty')).toBeVisible();
  });

  test('4. a burst forms a sequential queue: one toast at a time, none lost, none duplicated', async ({ browser }) => {
    const a = await open(await browser.newContext(), USERS.studentA.email);
    const mate = await open(await browser.newContext(), MATE.email);

    for (const n of [1, 2, 3, 4]) await recordVisit(a, `Burst visit ${n}`);
    await expect(mate.page.getByTestId('notification-badge')).toHaveText('4');

    const seen: string[] = [];
    const toasts = mate.page.getByTestId('toast');
    for (let i = 0; i < 4; i++) {
      await expect(toasts).toHaveCount(1);
      await expect(toasts.first()).toHaveAttribute('data-state', 'visible');
      seen.push((await toasts.first().getAttribute('data-toast-id'))!);
      await expect(mate.page.getByTestId('toast-progress')).toBeVisible();
      await mate.page.getByRole('button', { name: 'Dismiss notification' }).click();
      if (i < 3) await expect(toasts.first()).not.toHaveAttribute('data-toast-id', seen[i]!);
    }
    await expect(toasts).toHaveCount(0);
    expect(new Set(seen).size).toBe(4);
  });

  test('4b. hovering pauses the toast timer; an untouched toast dismisses itself', async ({ browser }) => {
    test.setTimeout(90_000);
    const a = await open(await browser.newContext(), USERS.studentA.email);
    const mate = await open(await browser.newContext(), MATE.email);
    await recordVisit(a, 'Hover visit');
    const toast = mate.page.getByTestId('toast');
    await expect(toast).toBeVisible();
    await toast.hover();
    await mate.page.waitForTimeout(7000); // longer than the 6s lifetime
    await expect(toast).toBeVisible();
    await mate.page.mouse.move(0, 0);
    await expect(toast).toHaveCount(0, { timeout: 15_000 });
  });

  test('5. refresh, offline and reconnect lose nothing', async ({ browser }) => {
    const context = await browser.newContext();
    // Record every WebSocket so the test can sever the live connection.
    await context.addInitScript(() => {
      const Native = window.WebSocket;
      const all: WebSocket[] = [];
      (window as unknown as { __sockets: WebSocket[] }).__sockets = all;
      window.WebSocket = class extends Native {
        constructor(url: string | URL, protocols?: string | string[]) { super(url, protocols); all.push(this); }
      } as typeof WebSocket;
    });
    const a = await open(await browser.newContext(), USERS.studentA.email);
    const mate = await open(context, MATE.email);

    await recordVisit(a, 'Before refresh');
    await expect(mate.page.getByTestId('notification-badge')).toHaveText('1');

    // refresh: persisted state comes back from the database
    await mate.page.reload();
    await expect(mate.page.getByTestId('notification-badge')).toHaveText('1');

    // offline: sever the socket and block the network, then create notifications that cannot be pushed
    await context.setOffline(true);
    await mate.page.evaluate(() => (window as unknown as { __sockets: WebSocket[] }).__sockets.forEach((s) => s.close()));
    await recordVisit(a, 'While offline 1');
    await recordVisit(a, 'While offline 2');
    await mate.page.waitForTimeout(500);
    await expect(mate.page.getByTestId('notification-badge')).toHaveText('1');

    // reconnect: everything missed shows up, with no duplicates
    await context.setOffline(false);
    await expect(mate.page.getByTestId('notification-badge')).toHaveText('3', { timeout: 20_000 });
    await mate.page.getByTestId('notification-bell').click();
    const items = mate.page.getByTestId('notification-item');
    await expect(items).toHaveCount(3);
    const ids = await items.evaluateAll((els) => els.map((e) => e.getAttribute('data-notification-id')));
    expect(new Set(ids).size).toBe(3);
  });

  test('6. the notification center shows unread/read correctly and navigates on click', async ({ browser }) => {
    const a = await open(await browser.newContext(), USERS.studentA.email);
    const mate = await open(await browser.newContext(), MATE.email);

    await recordVisit(a, 'Center visit 1');
    await recordVisit(a, 'Center visit 2');
    await expect(mate.page.getByTestId('notification-badge')).toHaveText('2');

    await mate.page.getByTestId('notification-bell').click();
    const items = mate.page.getByTestId('notification-item');
    await expect(items).toHaveCount(2);
    await expect(mate.page.locator('[data-testid="notification-item"][data-unread="true"]')).toHaveCount(2);

    // click one: it is marked read, the badge drops, and the page navigates to the visits screen
    await items.first().getByRole('button').click();
    await expect(mate.page).toHaveURL(/\/student\/visits\/[a-f0-9-]+#evidence-heading$/);
    await expect(mate.page.getByTestId('notification-badge')).toHaveText('1');

    // reopen: exactly one unread left; mark all read clears the badge and survives a reload
    await mate.page.getByTestId('notification-bell').click();
    await expect(mate.page.locator('[data-testid="notification-item"][data-unread="true"]')).toHaveCount(1);
    await mate.page.getByTestId('notification-mark-all').click();
    await expect(mate.page.getByTestId('notification-badge')).toHaveCount(0);
    await expect(mate.page.locator('[data-testid="notification-item"][data-unread="true"]')).toHaveCount(0);
    await mate.page.reload();
    await expect(mate.page.getByTestId('notification-bell')).toBeVisible();
    await expect(mate.page.getByTestId('notification-badge')).toHaveCount(0);
  });

  test('7. read state syncs across the same user\'s tabs; Escape closes the panel', async ({ browser }) => {
    const a = await open(await browser.newContext(), USERS.studentA.email);
    const context = await browser.newContext();
    const tab1 = await open(context, MATE.email);
    const tab2 = await context.newPage();
    await tab2.goto('/student/dashboard');
    await expect(tab2.getByTestId('notification-bell')).toBeVisible();
    await tab2.waitForTimeout(500);

    await recordVisit(a, 'Sync visit');
    await expect(tab1.page.getByTestId('notification-badge')).toHaveText('1');
    await expect(tab2.getByTestId('notification-badge')).toHaveText('1');

    await tab1.page.getByTestId('notification-bell').click();
    await tab1.page.getByTestId('notification-mark-all').click();
    await expect(tab1.page.getByTestId('notification-badge')).toHaveCount(0);
    await expect(tab2.getByTestId('notification-badge')).toHaveCount(0);

    await expect(tab1.page.getByTestId('notification-panel')).toBeVisible();
    await tab1.page.keyboard.press('Escape');
    await expect(tab1.page.getByTestId('notification-panel')).toHaveCount(0);
  });
});
