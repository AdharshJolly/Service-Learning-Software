import { test, expect } from '@playwright/test';
import { APP, IDS, USERS, apiFetch, resetAccountState, testSql, uiLogin } from './support/fixtures';
import type { Page } from '@playwright/test';

/** UI login that waits for the post-login redirect, so a following navigation cannot race it. */
/** CSRF token of the session the UI already established (a second login would itself need one). */
async function csrfOf(page: Page): Promise<string> {
  const me = await apiFetch(page, '/api/me');
  expect(me.status).toBe(200);
  return me.body.csrfToken as string;
}

async function signIn(page: Page, email: string, landing: string) {
  await uiLogin(page, email);
  await expect(page).toHaveURL(`${APP}${landing}`);
}

/**
 * Milestone F: community, field visits and evidence through the real UI and API.
 * State is arranged directly in the TEST database; the app under test is never bypassed.
 */
const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const F = { visitA: id(201), visitB: id(202), evidenceA: id(211), evidenceB: id(212) };

async function arrange(opts: { statusA?: string; communityA?: boolean } = {}) {
  const sql = testSql();
  try {
    await sql`DELETE FROM evidence`;
    await sql`DELETE FROM field_visits`;
    await sql`DELETE FROM communities`;
    await sql`DELETE FROM project_status_history WHERE project_id IN (${IDS.projectA}, ${IDS.projectB})`;
    await sql`UPDATE projects SET status = ${opts.statusA ?? 'IN_PROGRESS'}::project_status, feedback = NULL, title = 'Project A' WHERE id = ${IDS.projectA}`;
    await sql`UPDATE projects SET status = 'IN_PROGRESS', feedback = NULL, title = 'Project B' WHERE id = ${IDS.projectB}`;
    await sql`INSERT INTO communities (project_id, name, location) VALUES (${IDS.projectB}, 'Community B', 'Village B')`;
    if (opts.communityA) await sql`INSERT INTO communities (project_id, name, location) VALUES (${IDS.projectA}, 'Community A', 'Village A')`;
  } finally {
    await sql.end();
  }
}

/** Visits (and one evidence row each, without blobs) for both teams, to look at as other roles. */
async function seedVisits() {
  const sql = testSql();
  try {
    const [a] = await sql`SELECT id FROM student_profiles WHERE user_id = ${USERS.studentA.id}`;
    const [b] = await sql`SELECT id FROM student_profiles WHERE user_id = ${USERS.studentB.id}`;
    await sql`INSERT INTO field_visits (id, project_id, created_by_id, visited_at, title, purpose) VALUES
      (${F.visitA}, ${IDS.projectA}, ${a!.id}, now() - interval '2 days', 'Visit of Team A', 'Purpose A'),
      (${F.visitB}, ${IDS.projectB}, ${b!.id}, now() - interval '2 days', 'Visit of Team B', 'Purpose B')`;
    await sql`INSERT INTO evidence (id, visit_id, uploaded_by_id, type, file_name, mime_type, size_bytes, content_sha256, storage_key, caption) VALUES
      (${F.evidenceA}, ${F.visitA}, ${a!.id}, 'PHOTO', 'team-a-photo.png', 'image/png', 2048, ${'a'.repeat(64)}, ${'evidence/' + id(301)}, 'Team A group photo'),
      (${F.evidenceB}, ${F.visitB}, ${b!.id}, 'PHOTO', 'team-b-photo.png', 'image/png', 2048, ${'b'.repeat(64)}, ${'evidence/' + id(302)}, 'Team B secret photo')`;
  } finally {
    await sql.end();
  }
}

async function cleanup() {
  const sql = testSql();
  try {
    await sql`DELETE FROM evidence`;
    await sql`DELETE FROM field_visits`;
    await sql`DELETE FROM communities`;
    await sql`DELETE FROM project_status_history WHERE project_id IN (${IDS.projectA}, ${IDS.projectB})`;
    await sql`UPDATE projects SET status = 'APPROVED', feedback = NULL WHERE id IN (${IDS.projectA}, ${IDS.projectB})`;
  } finally {
    await sql.end();
  }
}

// Valid PNG signature + padding (the API classifies files by their bytes, so this is a real "PNG" to it).
const png = (marker: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(marker.padEnd(64, '.'))]);

test.beforeEach(async () => { await resetAccountState(); });
test.afterAll(async () => { await cleanup(); });

test.describe('student field-work workflow', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('46. student registers the community, records a visit, attaches evidence, sees the history, and deletes evidence', async ({ page }) => {
    await arrange({ communityA: false });
    await signIn(page, USERS.studentA.email, '/student/dashboard');
    await page.goto('/student/visits');

    // A visit cannot be recorded before the community exists; the form for it is offered instead.
    await expect(page.getByText('Register your community / NGO partner before recording visits.')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill('Hope Education Trust');
    await page.getByLabel('Location (optional)').fill('Ward 12');
    await page.getByRole('button', { name: 'Save community' }).click();
    await expect(page.getByTestId('community-name')).toHaveText('Hope Education Trust');

    // Record a visit.
    await page.getByLabel('Title').fill('Baseline survey');
    await page.getByLabel('Purpose').fill('Meet the coordinator and survey needs');
    await page.getByLabel('Notes / outcome (optional)').fill('Agreed on weekly sessions');
    await page.getByRole('button', { name: 'Record visit' }).click();
    const card = page.getByTestId('visit-card').filter({ hasText: 'Baseline survey' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('0 evidence files');

    // Evidence can be attached immediately without opening the visit.
    await expect(page.getByRole('form', { name: 'Attach evidence' })).toBeVisible();
    await page.getByRole('button', { name: 'Add geotag photo' }).click();
    await expect(page.getByText('Geotag photo capture is only available on a mobile device.')).toBeVisible();
    await page.getByRole('button', { name: 'Back to file upload' }).click();
    await expect(page.getByRole('button', { name: 'Add later' })).toBeVisible();

    // A file that is not really an image is refused by the server with a clear message.
    await page.getByLabel(/^File/).setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('this is not an image') });
    await page.getByRole('button', { name: 'Attach evidence' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /unsupported file type/i })).toBeVisible();
    await expect(card).toContainText('0 evidence files');

    // Client-side bounds are surfaced too (invalid coordinates come back from the API).
    await page.getByLabel(/^File/).setInputFiles({ name: 'site.png', mimeType: 'image/png', buffer: png('site photo') });
    await page.getByLabel('Latitude').fill('12.9716');
    await page.getByRole('button', { name: 'Attach evidence' }).click();
    await expect(page.getByLabel('Longitude')).toBeFocused();
    await expect(page.getByText('Enter both coordinates or leave both empty.')).toBeVisible();
    await expect(card).toContainText('0 evidence files');
    await page.getByLabel('Latitude').fill('123');
    await page.getByLabel('Longitude').fill('77.5946');
    await page.getByRole('button', { name: 'Attach evidence' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /latitude/i })).toBeVisible();

    // A valid upload with a caption and an (unverified) manual location.
    await page.getByLabel('Latitude').fill('12.9716');
    await page.getByLabel('Caption (optional)').fill('Site entrance');
    await page.getByRole('button', { name: 'Attach evidence' }).click();
    await expect(card).toContainText('1 evidence file');
    await card.click();
    await expect(page).toHaveURL(/\/student\/visits\/[0-9a-f-]{36}$/);
    await expect(page.getByText('Agreed on weekly sessions')).toBeVisible();
    const item = page.getByTestId('evidence-item');
    await expect(item).toHaveCount(1);
    await expect(item).toContainText('site.png');
    await expect(item).toContainText('Site entrance');
    await expect(item).toContainText('Reported location: 12.97160, 77.59460');
    await expect(item).toContainText('entered manually');
    await expect(item).toContainText('not verified');

    // The bytes round-trip through the authorized download endpoint (blob preview).
    await item.getByRole('button', { name: 'Preview' }).click();
    await expect(item.getByRole('img')).toBeVisible();

    // History lists it and survives a reload.
    await page.goto('/student/visits');
    await expect(page.getByTestId('visit-card').filter({ hasText: 'Baseline survey' })).toContainText('1 evidence file');

    // Server-side truth.
    const sql = testSql();
    try {
      const [v] = await sql`SELECT v.title, v.created_by_id, p.user_id FROM field_visits v JOIN student_profiles p ON p.id = v.created_by_id`;
      expect(v).toMatchObject({ title: 'Baseline survey', user_id: USERS.studentA.id });
      const [e] = await sql`SELECT file_name, location_source, mime_type, deleted_at FROM evidence`;
      expect(e).toMatchObject({ file_name: 'site.png', location_source: 'MANUAL', mime_type: 'image/png', deleted_at: null });
    } finally {
      await sql.end();
    }

    // Delete (two-step confirmation, no browser dialog).
    await page.getByTestId('visit-card').first().click();
    await page.getByRole('button', { name: 'Delete site.png' }).click();
    await page.getByRole('button', { name: 'Confirm delete' }).click();
    await expect(page.getByText('No evidence attached yet.')).toBeVisible();
    const sql2 = testSql();
    try {
      const [e] = await sql2`SELECT deleted_at, deleted_by_user_id FROM evidence`;
      expect(e!.deleted_at).not.toBeNull();
      expect(e!.deleted_by_user_id).toBe(USERS.studentA.id);
    } finally {
      await sql2.end();
    }
  });

  test('47. before the project is started the UI explains why visits cannot be recorded, and the API agrees', async ({ page }) => {
    await arrange({ statusA: 'APPROVED', communityA: true });
    await signIn(page, USERS.studentA.email, '/student/dashboard');
    await page.goto('/student/visits');
    await expect(page.getByRole('status')).toContainText('once faculty has started the project');
    await expect(page.getByRole('button', { name: 'Record visit' })).toHaveCount(0);

    const csrf = await csrfOf(page);
    const res = await apiFetch(page, `/api/projects/${IDS.projectA}/field-visits`, {
      method: 'POST', csrf, body: { title: 't', purpose: 'p', visitedAt: new Date(Date.now() - 3600_000).toISOString() },
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('FIELD_WORK_NOT_ALLOWED');
  });
});

test.describe('mobile geotag capture', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    userAgent: 'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
    geolocation: { latitude: 12.9716, longitude: 77.5946 },
    permissions: ['geolocation'],
  });

  test('captures, previews and uploads a geotagged photo from the visit', async ({ page }) => {
    await arrange({ communityA: true });
    await seedVisits();
    await page.addInitScript(() => {
      const getPosition = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      let firstRequest = true;
      navigator.geolocation.getCurrentPosition = (success, failure, options) => {
        if (firstRequest) {
          firstRequest = false;
          failure?.({ code: 1, message: 'Permission denied' } as GeolocationPositionError);
          return;
        }
        getPosition(success, failure, options);
      };
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        value: async () => {
          document.documentElement.dataset.cameraOpened = 'true';
          const canvas = document.createElement('canvas');
          canvas.width = 640;
          canvas.height = 480;
          const context = canvas.getContext('2d')!;
          const stream = canvas.captureStream(12);
          const timer = window.setInterval(() => {
            if (!stream.active) window.clearInterval(timer);
            context.fillStyle = '#21496a';
            context.fillRect(0, 0, canvas.width, canvas.height);
          }, 80);
          return stream;
        },
      });
    });
    await signIn(page, USERS.studentA.email, '/student/dashboard');
    await page.goto(`/student/visits/${F.visitA}`);
    await page.getByRole('button', { name: 'Add geotag photo' }).click();
    await expect(page.getByRole('button', { name: 'Take photo' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Allow location and camera' }).click();
    await expect(page.getByRole('region', { name: 'Geotag photo' }).getByRole('alert')).toContainText('Allow location access');
    await expect(page.locator('html')).not.toHaveAttribute('data-camera-opened', 'true');
    await page.getByRole('button', { name: 'Allow location and camera' }).click();
    await page.getByRole('button', { name: 'Take photo' }).click();
    await expect(page.getByRole('img', { name: 'Captured geotag preview' })).toBeVisible();
    await page.getByRole('region', { name: 'Geotag photo' }).getByLabel('Caption (optional)').fill('Captured on site');
    await page.getByRole('button', { name: 'Upload geotag photo' }).click();
    const item = page.getByTestId('evidence-item').filter({ hasText: 'Captured on site' });
    await expect(item).toContainText('Reported location: 12.97160, 77.59460');
    const sql = testSql();
    try {
      const [photo] = await sql`SELECT captured_at, location_source, mime_type FROM evidence WHERE caption = 'Captured on site'`;
      expect(photo).toMatchObject({ location_source: 'DEVICE', mime_type: 'image/jpeg' });
      expect(photo?.captured_at).toBeTruthy();
    } finally {
      await sql.end();
    }
  });
});

test.describe('faculty visibility', () => {
  test('48. assigned faculty sees the team\'s visits and evidence metadata, read-only; unrelated teams and faculty are denied', async ({ page }) => {
    await arrange({ communityA: true });
    await seedVisits();
    await signIn(page, USERS.faculty1.email, '/faculty/dashboard');
    await page.goto(`/faculty/teams/${IDS.teamA}#field-visits`);
    const visit = page.getByTestId('faculty-visit');
    await visit.getByText(/Evidence \(/).click();
    await expect(visit).toHaveCount(1);
    await expect(visit).toContainText('Visit of Team A');
    await expect(visit).toContainText('team-a-photo.png');
    await expect(visit).toContainText('Team A group photo');
    await page.getByRole('tab', { name: 'Project', exact: true }).click();
    await expect(page.getByText('Community A')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Delete / })).toHaveCount(0);
    await expect(page.getByText('Team B secret photo')).toHaveCount(0);

    // Guessed ids: another team's page, and its visit / evidence through the API, are refused.
    await page.goto(`/faculty/teams/${IDS.teamB}`);
    await expect(page.getByText('Forbidden')).toBeVisible();
    await expect(page.getByText('Team B secret photo')).toHaveCount(0);
    expect((await apiFetch(page, `/api/field-visits/${F.visitB}`)).status).toBe(403);
    expect((await apiFetch(page, `/api/evidence/${F.evidenceB}/file`)).status).toBe(403);
    expect((await apiFetch(page, `/api/projects/${IDS.projectB}/field-visits`)).status).toBe(403);
  });
});

test.describe('isolation between teams', () => {
  test('49. a student cannot reach another team\'s visit or evidence by guessing ids, in the UI or the API', async ({ page }) => {
    await arrange({ communityA: true });
    await seedVisits();
    await signIn(page, USERS.studentA.email, '/student/dashboard');

    await page.goto('/student/visits');
    await expect(page.getByTestId('visit-card')).toHaveCount(1);
    await expect(page.getByText('Visit of Team B')).toHaveCount(0);

    await page.goto(`/student/visits/${F.visitB}`);
    await expect(page.getByText('This visit is not available to you.')).toBeVisible();
    await expect(page.getByText('Team B secret photo')).toHaveCount(0);

    const csrf = await csrfOf(page);
    expect((await apiFetch(page, `/api/field-visits/${F.visitB}`)).status).toBe(403);
    expect((await apiFetch(page, `/api/projects/${IDS.projectB}/field-visits`)).status).toBe(403);
    expect((await apiFetch(page, `/api/evidence/${F.evidenceB}/file`)).status).toBe(403);
    expect((await apiFetch(page, `/api/evidence/${F.evidenceB}`, { method: 'DELETE', csrf })).status).toBe(403);
    expect((await apiFetch(page, `/api/field-visits/${F.visitB}`, { method: 'PATCH', csrf, body: { title: 'pwned' } })).status).toBe(403);
    expect((await apiFetch(page, `/api/projects/${IDS.projectB}/community`, { method: 'PUT', csrf, body: { name: 'pwned' } })).status).toBe(403);
    // A missing id looks exactly the same.
    const ghost = await apiFetch(page, `/api/field-visits/${id(999)}`);
    expect(ghost.status).toBe(403);

    const sql = testSql();
    try {
      const [v] = await sql`SELECT title FROM field_visits WHERE id = ${F.visitB}`;
      expect(v!.title).toBe('Visit of Team B');
      const [e] = await sql`SELECT deleted_at FROM evidence WHERE id = ${F.evidenceB}`;
      expect(e!.deleted_at).toBeNull();
    } finally {
      await sql.end();
    }
  });
});
