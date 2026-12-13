// Run against Next with NEXT_PUBLIC_API_URL=same-origin.
const assert = require('node:assert/strict');
const { chromium, expect: baseExpect } = require('@playwright/test');
const expect = baseExpect.configure({ timeout: 25_000 });
const origin = process.env.OFFLINE_TEST_ORIGIN || 'http://localhost:3456';
const start = '2026-12-01T06:30:00.000Z';
const week = { weekNumber: 1, start, end: '2026-12-08T06:30:00.000Z', current: true };
const student = { id: 'student-1', role: 'STUDENT', email: 'student@example.test', teamId: 'team-1', projectStatus: 'IN_PROGRESS' };
const team = { team: { id: 'team-1' }, project: { id: 'project-1', title: 'Reading project', status: 'IN_PROGRESS' }, community: { name: 'Community partner' } };
const visitAttempts = [];
const photoAttempts = [];
let teamDraft = null;
let conflict = false;
let serverVisit = null;
let activeUser = student;

async function fixture(route) {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  if (path === '/api/me') return route.fulfill({ json: { user: activeUser, csrfToken: 'test-token' } });
  if (path === '/api/teams/team-1') return route.fulfill({ json: team });
  if (path === '/api/teams/team-1/weekly-updates') return route.fulfill({ json: { weeks: [week], updates: teamDraft ? [teamDraft] : [], reviews: [] } });
  if (path === '/api/weekly-updates') {
    const input = request.postDataJSON();
    assert.equal(input.action, 'DRAFT');
    assert.equal(input.expectedWeekStart, start);
    if (conflict) return route.fulfill({ status: 409, json: { error: 'Weekly update changed' } });
    assert.equal(input.expectedUpdatedAt, teamDraft?.updatedAt ?? null);
    teamDraft = { ...input, id: 'draft-1', status: 'DRAFT', updatedAt: '2026-12-13T10:00:00.000Z' };
    return route.fulfill({ json: { update: teamDraft } });
  }
  if (path === '/api/projects/project-1/field-visits') {
    if (request.method() === 'GET') return route.fulfill({ json: { visits: serverVisit ? [serverVisit] : [] } });
    const input = request.postDataJSON();
    assert.match(input.clientId, /^[\da-f-]{36}$/);
    visitAttempts.push(input.clientId);
    serverVisit ??= { ...input, id: input.clientId, evidence: [] };
    if (visitAttempts.length === 1) return route.abort('connectionreset');
    return route.fulfill({ json: { visit: { id: input.clientId } } });
  }
  if (/^\/api\/field-visits\/[^/]+\/evidence$/.test(path)) {
    const multipart = request.postDataBuffer().toString();
    assert.match(multipart, /field-photo\.png/);
    const id = multipart.match(/name="clientId"\r\n\r\n([\da-f-]{36})/)[1];
    photoAttempts.push(id);
    if (photoAttempts.length === 1) return route.abort('connectionreset');
    return route.fulfill({ json: { evidence: { id } } });
  }
  return route.fulfill({ json: { items: [], unreadCount: 0 } });
}

async function main() {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await context.route('**/api/**', fixture);
    let page = await context.newPage();
    await page.goto(origin + '/student/progress');
    await page.getByRole('button', { name: 'Open offline workspace' }).click();
    await expect(page.getByRole('heading', { name: 'Offline workspace' })).toBeVisible();
    const summary = () => page.getByLabel('Summary of progress');
    await context.setOffline(true);
    await summary().fill('Fieldwork notes from airplane mode');
    await page.getByLabel('Visit title').fill('Community visit');
    await page.getByLabel('Purpose', { exact: true }).fill('Read with students');
    await page.getByLabel('Photos (optional)').setInputFiles({
      name: 'field-photo.png', mimeType: 'image/png', buffer: Buffer.from('test photo'),
    });
    await page.getByRole('button', { name: 'Save visit on this device' }).click();
    await expect(page.getByText('Visit saved on this device.')).toBeVisible();
    await page.close();

    page = await context.newPage();
    await page.goto(origin + '/student/progress');
    await expect(page.getByRole('heading', { name: 'Offline workspace' })).toBeVisible();
    await expect(summary()).toHaveValue('Fieldwork notes from airplane mode');
    await expect(page.getByText(/1 pending photo/)).toBeVisible();
    await page.getByText('View saved notes').click();
    await expect(page.getByText('Read with students')).toBeVisible();
    await expect(page.getByText('field-photo.png')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await context.setOffline(false);
    await page.goto(origin + '/student/visits');
    const pendingVisits = page.getByRole('region', { name: 'Waiting to sync' });
    await expect(pendingVisits.getByText('Community visit')).toBeVisible();
    await expect(pendingVisits).toContainText(/1 photo waiting/);
    await pendingVisits.getByRole('link', { name: 'Open pending uploads' }).click();

    await page.getByRole('button', { name: 'Save team draft' }).click();
    await expect(page.getByText(/Team draft saved/)).toBeVisible();
    assert.equal(teamDraft.summary, 'Fieldwork notes from airplane mode');
    conflict = true;
    await summary().fill('Unmerged edits');
    await page.getByRole('button', { name: 'Save team draft' }).click();
    await expect(page.getByText(/The team report changed/)).toBeVisible();
    await page.reload();
    await expect(summary()).toHaveValue('Unmerged edits');

    const sync = () => page.getByRole('button', { name: 'Sync visit: Community visit' });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await sync().click();
      await expect(page.getByText(/Could not reach Service Learning/)).toBeVisible();
      await expect(sync()).toBeEnabled();
      await page.reload();
    }
    await sync().click();
    await expect(page.getByText('Synced Community visit.')).toBeVisible();
    assert.equal(new Set(visitAttempts).size, 1);
    assert.equal(new Set(photoAttempts).size, 1);
    assert.deepEqual([visitAttempts.length, photoAttempts.length], [3, 2]);
    await page.goto(origin + '/student/visits');
    await expect(page.getByTestId('visit-card')).toContainText('Saved to team');
    await expect(page.getByRole('region', { name: 'Waiting to sync' })).toHaveCount(0);
    activeUser = { ...student, id: 'another-student' };
    await page.goto(origin + '/student-offline.html');
    await expect(page.getByText(/workspace belongs to a different account/)).toBeVisible();
    await expect(summary()).toBeHidden();
    console.log('Offline reopen, 390 px layout, draft sync and conflict, visit/photo retry and account isolation passed.');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
