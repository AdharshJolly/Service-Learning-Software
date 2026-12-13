import { test, expect } from '@playwright/test';
import { APP, IDS, USERS, apiFetch, apiLogin, resetAccountState, testSql, uiLogin } from './support/fixtures';

type Status = 'PROPOSED' | 'APPROVED' | 'IN_PROGRESS' | 'COMPLETED' | 'REJECTED';

/** Arrange server-side project state directly in the TEST database (never through the app under test). */
async function arrange(projectId: string, status: Status, feedback: string | null = null) {
  const sql = testSql();
  try {
    await sql`DELETE FROM project_status_history WHERE project_id = ${projectId}`;
    await sql`UPDATE projects SET status = ${status}::project_status, feedback = ${feedback}, title = ${projectId === IDS.projectA ? 'Project A' : 'Project B'} WHERE id = ${projectId}`;
  } finally {
    await sql.end();
  }
}
async function projectRow(projectId: string) {
  const sql = testSql();
  try {
    const [p] = await sql`SELECT status, title FROM projects WHERE id = ${projectId}`;
    const history = await sql`SELECT from_status, to_status FROM project_status_history WHERE project_id = ${projectId} ORDER BY created_at, id`;
    return { status: p!.status as string, title: p!.title as string, history: history.map((h) => `${h.from_status ?? '-'}>${h.to_status}`) };
  } finally {
    await sql.end();
  }
}

test.beforeEach(async () => {
  await resetAccountState();
  await arrange(IDS.projectA, 'APPROVED');
  await arrange(IDS.projectB, 'APPROVED');
});

const patchStatus = (page: import('@playwright/test').Page, csrf: string, id: string, body: unknown) =>
  apiFetch(page, `/api/projects/${id}/status`, { method: 'PATCH', csrf, body });

test.describe('student workflow', () => {
  test('32. student logs in through the UI and sees their own team and project', async ({ page }) => {
    await uiLogin(page, USERS.studentA.email);
    await expect(page).toHaveURL(`${APP}/student/dashboard`);
    await expect(page.getByText('Team A').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Project A' })).toBeVisible();
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Team B')).toHaveCount(0);
    await expect(page.getByText('Project B')).toHaveCount(0);
  });

  test('33. a rejected project can be edited and resubmitted through the UI (REJECTED -> PROPOSED)', async ({ page }) => {
    await arrange(IDS.projectA, 'REJECTED', 'Please narrow the scope');
    await uiLogin(page, USERS.studentA.email);
    await expect(page.getByText('Please narrow the scope')).toBeVisible();
    await page.getByLabel('Project Title').fill('Project A (revised)');
    await page.getByLabel(/Community \/ NGO partner name/).fill('Community A');
    await page.getByRole('button', { name: /resubmit proposal/i }).click();
    await expect(page.getByRole('heading', { name: 'Project A (revised)' })).toBeVisible();
    await expect(page.getByText('Proposed', { exact: true }).first()).toBeVisible();
    expect(await projectRow(IDS.projectA)).toMatchObject({ status: 'PROPOSED', title: 'Project A (revised)', history: ['REJECTED>PROPOSED'] });
  });

  test('34. forbidden transitions and edits are rejected by the API and change nothing', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.studentA.email);
    // approving / completing own project: role may not request these targets
    expect((await patchStatus(page, csrf, IDS.projectA, { status: 'APPROVED' })).status).toBe(403);
    expect((await patchStatus(page, csrf, IDS.projectA, { status: 'COMPLETED' })).status).toBe(403);
    // resubmit is only legal from REJECTED
    const resubmit = await patchStatus(page, csrf, IDS.projectA, { status: 'PROPOSED' });
    expect(resubmit.status).toBe(409);
    expect(resubmit.body.code).toBe('INVALID_PROJECT_TRANSITION');
    // generic PATCH can neither edit a locked project nor carry a status
    const edit = await apiFetch(page, `/api/projects/${IDS.projectA}`, { method: 'PATCH', csrf, body: { title: 'sneaky' } });
    expect(edit.status).toBe(409);
    expect(edit.body.code).toBe('PROJECT_NOT_EDITABLE');
    expect((await apiFetch(page, `/api/projects/${IDS.projectA}`, { method: 'PATCH', csrf, body: { status: 'PROPOSED' } })).status).toBe(400);
    // another team's project
    expect((await patchStatus(page, csrf, IDS.projectB, { status: 'PROPOSED' })).status).toBe(403);
    expect((await apiFetch(page, `/api/projects/${IDS.projectB}`, { method: 'PATCH', csrf, body: { title: 'hijack' } })).status).toBe(403);
    expect(await projectRow(IDS.projectA)).toMatchObject({ status: 'APPROVED', title: 'Project A', history: [] });
    expect((await projectRow(IDS.projectB)).status).toBe('APPROVED');
  });
});

test.describe('faculty workflow', () => {
  test('35. assigned faculty moves a project PROPOSED -> APPROVED -> IN_PROGRESS -> COMPLETED in the UI', async ({ page }) => {
    await arrange(IDS.projectA, 'PROPOSED');
    await uiLogin(page, USERS.faculty1.email);
    await expect(page).toHaveURL(`${APP}/faculty/dashboard`);
    await page.goto(`/faculty/teams/${IDS.teamA}#project-review`);
    await expect(page.getByText('Project A').first()).toBeVisible();

    await expect(page.getByRole('button', { name: 'Mark Complete' })).toHaveCount(0); // not offered yet
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByRole('button', { name: 'Start Project' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Start Project' }).click();
    await expect(page.getByRole('button', { name: 'Mark Complete' })).toBeVisible();
    await page.getByRole('button', { name: 'Mark Complete' }).click();
    await expect(page.getByRole('tabpanel', { name: 'Project' }).getByText('Completed', { exact: true }).first()).toBeVisible();
    for (const name of ['Approve', 'Reject', 'Start Project', 'Mark Complete']) {
      await expect(page.getByRole('button', { name })).toHaveCount(0); // COMPLETED is terminal
    }
    expect((await projectRow(IDS.projectA)).history).toEqual(['PROPOSED>APPROVED', 'APPROVED>IN_PROGRESS', 'IN_PROGRESS>COMPLETED']);
  });

  test('36. rejecting requires a reason; the reason is stored and shown as feedback', async ({ page }) => {
    await arrange(IDS.projectA, 'PROPOSED');
    await uiLogin(page, USERS.faculty1.email);
    await expect(page).toHaveURL(`${APP}/faculty/dashboard`);
    await page.goto(`/faculty/teams/${IDS.teamA}#project-review`);
    await page.getByRole('button', { name: 'Reject' }).click();
    await page.getByRole('button', { name: 'Confirm Rejection' }).click();
    await expect(page.getByText('Please provide a reason for rejecting the project.')).toBeVisible();
    expect((await projectRow(IDS.projectA)).status).toBe('PROPOSED');
    await page.getByPlaceholder(/explain what the team needs to fix/i).fill('Scope is too broad');
    await page.getByRole('button', { name: 'Confirm Rejection' }).click();
    await expect(page.getByRole('tabpanel', { name: 'Project' }).getByText('Rejected', { exact: true }).first()).toBeVisible();
    expect(await projectRow(IDS.projectA)).toMatchObject({ status: 'REJECTED', history: ['PROPOSED>REJECTED'] });
  });

  test('37. invalid transitions and unrelated teams are rejected by the API', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.faculty1.email);
    await arrange(IDS.projectA, 'PROPOSED');
    const skip = await patchStatus(page, csrf, IDS.projectA, { status: 'COMPLETED' });
    expect(skip.status).toBe(409);
    expect(skip.body.code).toBe('INVALID_PROJECT_TRANSITION');
    expect((await patchStatus(page, csrf, IDS.projectA, { status: 'PROPOSED' })).status).toBe(403); // faculty may never resubmit
    expect((await patchStatus(page, csrf, IDS.projectA, { status: 'REJECTED' })).status).toBe(400); // comment required
    expect((await projectRow(IDS.projectA)).status).toBe('PROPOSED');

    // unrelated team (assigned to faculty2)
    await arrange(IDS.projectB, 'PROPOSED');
    expect((await patchStatus(page, csrf, IDS.projectB, { status: 'APPROVED' })).status).toBe(403);
    expect((await apiFetch(page, `/api/teams/${IDS.teamB}`)).status).toBe(403);
    expect((await projectRow(IDS.projectB)).status).toBe('PROPOSED');
    await page.goto(`/faculty/teams/${IDS.teamB}`);
    await expect(page.getByText('Project B')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  });

  test('38. a completed project cannot move backward', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.faculty1.email);
    await arrange(IDS.projectA, 'COMPLETED');
    for (const status of ['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED']) {
      expect([403, 409]).toContain((await patchStatus(page, csrf, IDS.projectA, { status })).status);
    }
    expect((await projectRow(IDS.projectA)).status).toBe('COMPLETED');
  });
});

test.describe('admin workflow', () => {
  test('39. admin signs in through the UI and may advance any team under the same state machine', async ({ page }) => {
    await uiLogin(page, USERS.admin.email);
    await expect(page).toHaveURL(`${APP}/admin/dashboard`);
    const csrf = (await apiFetch(page, '/api/me')).body.csrfToken as string;
    await arrange(IDS.projectB, 'PROPOSED');
    expect((await patchStatus(page, csrf, IDS.projectB, { status: 'COMPLETED' })).status).toBe(409); // no override
    expect((await patchStatus(page, csrf, IDS.projectB, { status: 'APPROVED' })).status).toBe(200); // no assignment needed
    expect((await patchStatus(page, csrf, IDS.projectB, { status: 'PROPOSED' })).status).toBe(403); // cannot impersonate the team
    expect((await projectRow(IDS.projectB)).history).toEqual(['PROPOSED>APPROVED']);
  });

  test('40. lower roles cannot use admin capabilities (API and UI)', async ({ page }) => {
    for (const email of [USERS.studentA.email, USERS.faculty1.email]) {
      await page.context().clearCookies(); // fresh browser identity per role
      const csrf = await apiLogin(page, email);
      expect((await apiFetch(page, '/api/faculty')).status).toBe(403);
      expect((await apiFetch(page, '/api/students')).status).toBe(403);
      expect((await apiFetch(page, '/api/cycles', {
        method: 'POST', csrf, body: { name: 'x', academicYear: '2026', department: 'CS', startDate: '2026-01-01', endDate: '2026-12-01' },
      })).status).toBe(403);
      expect((await apiFetch(page, '/api/teams', { method: 'POST', csrf, body: { name: 'x', cycleId: IDS.cycle } })).status).toBe(403);
    }
    await page.goto('/admin/dashboard');
    await expect(page).not.toHaveURL(`${APP}/admin/dashboard`);
  });
});
