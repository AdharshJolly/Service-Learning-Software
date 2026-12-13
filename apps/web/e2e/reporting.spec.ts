import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { API, APP, IDS, USERS, apiFetch, apiLogin, resetAccountState, testSql, uiLogin } from './support/fixtures';
import type { Page } from '@playwright/test';

/**
 * Milestone I: report generation and download through the real UI and API. State is arranged directly in the TEST
 * database; the app under test is never bypassed.
 */
async function signIn(page: Page, email: string, landing: string) {
  await uiLogin(page, email);
  await expect(page).toHaveURL(`${APP}${landing}`);
}

async function arrange() {
  const sql = testSql();
  try {
    await sql`TRUNCATE TABLE report_artifacts, report_jobs, reports`; // TRUNCATE is exempt from the row-level immutability trigger
    await sql`UPDATE projects SET title = CASE WHEN id = ${IDS.projectA} THEN 'Project A' ELSE 'Project B' END WHERE id IN (${IDS.projectA}, ${IDS.projectB})`;
    await sql`INSERT INTO faculty_assignments (team_id, faculty_id) SELECT ${IDS.teamA}, id FROM faculty_profiles WHERE user_id = ${USERS.faculty1.id} ON CONFLICT DO NOTHING`;
  } finally {
    await sql.end();
  }
}

test.beforeEach(async () => { await resetAccountState(); await arrange(); });
test.afterAll(async () => {
  const sql = testSql();
  try {
    await sql`TRUNCATE TABLE report_artifacts, report_jobs, reports`;
    await sql`UPDATE projects SET title = CASE WHEN id = ${IDS.projectA} THEN 'Project A' ELSE 'Project B' END WHERE id IN (${IDS.projectA}, ${IDS.projectB})`;
  } finally {
    await sql.end();
  }
});

async function makeReport(page: import('@playwright/test').Page, csrf: string, body: Record<string, unknown>) {
  const queued = await apiFetch(page, '/api/reports/jobs', { method: 'POST', csrf, body });
  if (queued.status !== 202) return { status: queued.status, body: queued.body, report: null as null | { id: string; artifacts: { format: string; contentSha256: string }[] } };
  const jobId = queued.body.job.id as string;
  let reportId: string | null = null;
  await expect.poll(async () => {
    const job = await apiFetch(page, `/api/reports/jobs/${jobId}`);
    reportId = job.body.job.reportId;
    return job.body.job.status;
  }, { timeout: 60_000 }).toBe('SUCCEEDED');
  const full = await apiFetch(page, `/api/reports/${reportId}`);
  return { status: 201, body: full.body, report: full.body.report as { id: string; artifacts: { format: string; contentSha256: string }[] } };
}

async function saved(download: import('@playwright/test').Download): Promise<Buffer> {
  const path = await download.path();
  return readFile(path);
}

test.describe('reporting', () => {
  test('59. faculty opens an assigned team, generates a report, and downloads the PDF and the PPTX', async ({ page }) => {
    await signIn(page, USERS.faculty1.email, '/faculty/dashboard');
    await page.goto(`/faculty/teams/${IDS.teamA}#team-report`);
    const panel = page.getByTestId('team-report-panel');
    await expect(panel).toHaveAttribute('data-phase', 'ready');
    await expect(panel.getByTestId('report-status')).toHaveText('Ready');

    await panel.getByTestId('report-generate').click();
    await expect(panel).toHaveAttribute('data-phase', 'generated');
    await expect(panel.getByText('Report generated')).toBeVisible();
    await expect(panel.getByTestId('report-generated-at')).toContainText('Generated at');
    await expect(panel.getByTestId('report-generated-at')).toContainText('data as of');
    await page.reload();
    await expect(panel.getByTestId('report-download-pdf')).toBeVisible();

    const [pdf] = await Promise.all([page.waitForEvent('download'), panel.getByTestId('report-download-pdf').click()]);
    expect(pdf.suggestedFilename()).toMatch(/^team-report-\d{8}\.pdf$/);
    expect((await saved(pdf)).subarray(0, 5).toString()).toBe('%PDF-');

    const [pptx] = await Promise.all([page.waitForEvent('download'), panel.getByTestId('report-download-pptx').click()]);
    expect(pptx.suggestedFilename()).toMatch(/^team-report-\d{8}\.pptx$/);
    expect(Array.from((await saved(pptx)).subarray(0, 2))).toEqual([0x50, 0x4b]);

    // exactly one report was persisted, with both artifacts, attributed to this faculty member
    const sql = testSql();
    try {
      const rows = await sql`SELECT r.report_type, r.generated_by_user_id, r.schema_version, (SELECT count(*)::int FROM report_artifacts a WHERE a.report_id = r.id) AS artifacts FROM reports r`;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ report_type: 'TEAM', generated_by_user_id: USERS.faculty1.id, schema_version: 1, artifacts: 2 });
    } finally {
      await sql.end();
    }
  });

  test('59b. a double click generates one report (one job per click)', async ({ page }) => {
    await signIn(page, USERS.faculty1.email, '/faculty/dashboard');
    await page.goto(`/faculty/teams/${IDS.teamA}#team-report`);
    const panel = page.getByTestId('team-report-panel');
    await panel.getByTestId('report-generate').dblclick();
    await expect(panel).toHaveAttribute('data-phase', 'generated');
    const sql = testSql();
    try {
      expect((await sql`SELECT count(*)::int AS n FROM reports`)[0]!.n).toBe(1);
    } finally {
      await sql.end();
    }
  });

  test('60. Reports opens from the faculty dashboard and reports on assigned teams', async ({ page }) => {
    await signIn(page, USERS.faculty1.email, '/faculty/dashboard');
    await page.getByRole('link', { name: /Faculty reports/ }).click();
    const panel = page.getByTestId('faculty-report-panel');
    await panel.getByTestId('report-generate').click();
    await expect(panel).toHaveAttribute('data-phase', 'generated');
    const [pdf] = await Promise.all([page.waitForEvent('download'), panel.getByTestId('report-download-pdf').click()]);
    expect(pdf.suggestedFilename()).toMatch(/^faculty-report-\d{8}\.pdf$/);
    const sql = testSql();
    try {
      const [row] = await sql`SELECT snapshot FROM reports`;
      const snap = typeof row!.snapshot === 'string' ? JSON.parse(row!.snapshot) : row!.snapshot;
      expect(snap.payload.teams.map((t: { name: string }) => t.name)).toEqual(['Team A']);
      expect(JSON.stringify(snap)).not.toContain('Team B');
    } finally {
      await sql.end();
    }
  });

  test('61. an unauthorized faculty member is denied the team, the generation API, and another faculty member\'s report', async ({ page }) => {
    // faculty1 makes a report through the API
    const csrf1 = await apiLogin(page, USERS.faculty1.email);
    const made = await makeReport(page, csrf1, { reportType: 'TEAM', teamId: IDS.teamA });
    expect(made.status).toBe(201);
    const id = made.report!.id;

    // faculty2 (assigned to team B only)
    await page.context().clearCookies();
    const csrf2 = await apiLogin(page, USERS.faculty2.email);
    const create = await makeReport(page, csrf2, { reportType: 'TEAM', teamId: IDS.teamA });
    expect(create.status).toBe(403);
    expect(create.body.code).toBe('REPORT_ACCESS_DENIED');
    for (const path of [`/api/reports/${id}`, `/api/reports/${id}/file?format=PDF`, `/api/reports/${id}/file?format=PPTX`]) {
      const res = await apiFetch(page, path);
      expect(res.status, path).toBe(403);
      expect(res.body.code).toBe('REPORT_ACCESS_DENIED');
    }
    // and the UI: the other team's monitoring page offers no report controls
    await page.goto(`/faculty/teams/${IDS.teamA}`);
    await expect(page.getByTestId('team-report-panel')).toHaveCount(0);
  });

  test('62. a student cannot reach report endpoints', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.studentA.email);
    const res = await apiFetch(page, '/api/reports/jobs', { method: 'POST', csrf, body: { reportType: 'TEAM', teamId: IDS.teamA } });
    expect(res.status).toBe(403);
  });

  test('63. an admin generates a report from the team page and downloads the artifact', async ({ page }) => {
    await signIn(page, USERS.admin.email, '/admin/dashboard');
    await page.goto(`/admin/teams/${IDS.teamB}`);
    const panel = page.getByTestId('team-report-panel');
    await panel.getByTestId('report-generate').click();
    await expect(panel).toHaveAttribute('data-phase', 'generated');
    const [pptx] = await Promise.all([page.waitForEvent('download'), panel.getByTestId('report-download-pptx').click()]);
    expect(Array.from((await saved(pptx)).subarray(0, 2))).toEqual([0x50, 0x4b]);
    const sql = testSql();
    try {
      const rows = await sql`SELECT generated_by_user_id, team_id FROM reports`;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ generated_by_user_id: USERS.admin.id, team_id: IDS.teamB });
    } finally {
      await sql.end();
    }
  });

  test('64. snapshot: an old report is unchanged after the data changes, and a new report shows the change', async ({ page }) => {
    const csrf = await apiLogin(page, USERS.faculty1.email);
    const first = await makeReport(page, csrf, { reportType: 'TEAM', teamId: IDS.teamA });
    expect(first.status).toBe(201);
    const oldReport = first.report!;

    const sql = testSql();
    try {
      await sql`UPDATE projects SET title = 'Project A renamed after report' WHERE id = ${IDS.projectA}`;
    } finally {
      await sql.end();
    }

    // The artifact served now is byte-identical to the one generated before the change (hash computed in the browser).
    const hashes = await page.evaluate(async ({ API, id }) => {
      const out: Record<string, string> = {};
      for (const f of ['PDF', 'PPTX']) {
        const res = await fetch(`${API}/api/reports/${id}/file?format=${f}`, { credentials: 'include' });
        const buf = await crypto.subtle.digest('SHA-256', await res.arrayBuffer());
        out[f] = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
      }
      return out;
    }, { API, id: oldReport.id });
    for (const a of oldReport.artifacts) expect(hashes[a.format]).toBe(a.contentSha256);

    const meta = await apiFetch(page, `/api/reports/${oldReport.id}`);
    expect(meta.body.report).toEqual(oldReport);

    const second = await makeReport(page, csrf, { reportType: 'TEAM', teamId: IDS.teamA });
    expect(second.status).toBe(201);
    expect(second.report!.id).not.toBe(oldReport.id);

    const check = testSql();
    try {
      const snap = async (id: string) => { const [r] = await check`SELECT snapshot FROM reports WHERE id = ${id}`; return JSON.stringify(typeof r!.snapshot === 'string' ? JSON.parse(r!.snapshot) : r!.snapshot); };
      expect(await snap(oldReport.id)).toContain('Project A');
      expect(await snap(oldReport.id)).not.toContain('renamed after report');
      expect(await snap(second.report!.id)).toContain('Project A renamed after report');
    } finally {
      await check.end();
    }
  });
});
