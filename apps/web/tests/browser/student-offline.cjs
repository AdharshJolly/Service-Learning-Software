// Intercept the API while exercising the real student forms.
const assert = require('node:assert/strict');
const { chromium, expect: baseExpect } = require('@playwright/test');
const expect = baseExpect.configure({ timeout: 25_000 });
const origin = process.env.OFFLINE_TEST_ORIGIN || 'http://localhost:3456';
const start = '2026-12-01T06:30:00.000Z';
const week = { weekNumber: 1, start, end: '2026-12-08T06:30:00.000Z', current: true };
const student = { id: 'student-1', role: 'STUDENT', email: 'student@example.test', teamId: 'team-1', projectStatus: 'IN_PROGRESS' };
const team = { fieldWork: { canRecordVisits: true }, team: { id: 'team-1' }, project: { id: 'project-1', title: 'Reading project', status: 'IN_PROGRESS' }, community: { name: 'Community partner' } };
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
    assert.ok(['DRAFT', 'SUBMIT'].includes(input.action));
    assert.equal(input.expectedWeekStart, start);
    if (conflict) return route.fulfill({ status: 409, json: { error: 'Weekly update changed' } });
    assert.equal(input.expectedUpdatedAt, teamDraft?.updatedAt ?? null);
    teamDraft = { ...input, id: 'draft-1', status: input.action === 'SUBMIT' ? 'SUBMITTED' : 'DRAFT', updatedAt: '2026-12-13T10:00:00.000Z' };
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
  return route.fulfill({ json: { notifications: [], nextCursor: null, unreadCount: 0 } });
}

async function main() {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, ignoreHTTPSErrors: true });
    await context.route('**/api/**', fixture);
    let page = await context.newPage();
    await page.goto(origin + '/student/progress');
    const pending = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('sl-pending:')).length);
    await page.getByLabel('Summary of progress').fill('Local draft');
    await expect(page.getByText('Open offline workspace')).toHaveCount(0);
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect.poll(pending).toBe(1);
    assert.equal(teamDraft, null);
    await context.setOffline(false);
    await expect.poll(pending).toBe(0);
    assert.equal(teamDraft.summary, 'Local draft');

    await page.goto(origin + '/student/visits');
    await page.getByLabel('Title', { exact: true }).fill('Field trip');
    await context.setOffline(true);
    await page.getByLabel('Purpose').fill('Community visit');
    await page.getByRole('button', { name: 'Record visit' }).click();
    await expect(page.getByRole('heading', { name: /Saved on this device/ })).toBeVisible();
    await page.locator('input[type=file]').setInputFiles({ name: 'field-photo.png', mimeType: 'image/png', buffer: Buffer.from('sample') });
    await page.getByRole('button', { name: 'Attach evidence' }).click();
    await expect(page.getByText(/2 pending/)).toBeVisible();
    assert.equal(visitAttempts.length, 0);
    await page.close();

    activeUser = { ...student, id: 'student-2' };
    await context.setOffline(false);
    page = await context.newPage();
    await page.goto(origin + '/student/visits');
    await expect(page.getByText('No visits yet')).toBeVisible();
    await expect(page.getByText('Field trip')).toHaveCount(0);
    assert.equal(visitAttempts.length, 0);
    activeUser = student;
    await page.reload();
    await expect.poll(() => visitAttempts.length).toBeGreaterThanOrEqual(1);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => photoAttempts.length).toBeGreaterThanOrEqual(1);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => photoAttempts.length).toBe(2);
    await expect.poll(pending).toBe(0);
    assert.equal(visitAttempts.length, 2);
    assert.equal(new Set(visitAttempts).size, 1);
    assert.equal(new Set(photoAttempts).size, 1);
    await expect(page.getByText('Waiting to sync')).toHaveCount(0);

    await page.goto(origin + '/student/progress');
    await page.getByLabel('Summary of progress').fill('Changes retained');
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect.poll(pending).toBe(1);
    conflict = true;
    await context.setOffline(false);
    await expect(page.getByText(/A report changed/)).toBeVisible();
    assert.equal(await pending(), 1);
    assert.equal(teamDraft.summary, 'Local draft');
    conflict = false;
    await page.getByLabel('Work completed').fill('Interviews');
    await page.getByLabel('Next steps').fill('Follow up');
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Submit for review' }).click();
    await expect.poll(() => page.evaluate(() => {
      const id = Object.keys(localStorage).find(k => k.startsWith('sl-pending:'));
      return id && JSON.parse(localStorage.getItem(id)).body.action;
    })).toBe('SUBMIT');
    await context.setOffline(false);
    await expect.poll(pending).toBe(0);
    assert.equal(teamDraft.status, 'SUBMITTED');
    await expect(page.getByText(/Update locked/)).toBeVisible();
    console.log('PASS automatic report sync, visit and file retries, account separation, conflict retention');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
