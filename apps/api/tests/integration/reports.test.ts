import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { schema, sql, eq } from '@service-learning/db';
import { resetAndSeed, FX, withDb } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';
import { arrangeFieldWork, fileBytes, makeEvidence, makeVisit } from '../support/field-work';
import { rows } from '../support/domain';
import { pdfText, pptxText } from '../support/report-extract';
import { createReport, type ReportDto } from '../../src/reporting/service';
import { canonicalJson } from '../../src/reporting/canonical';
import { rendererFor } from '../../src/reporting/renderers';
import { getReportStorage, type ArtifactStorage } from '../../src/storage';
import { HttpError } from '../../src/errors';
import type { ReportSnapshot } from '../../src/domain/reporting';

let admin: Session, faculty1: Session, faculty2: Session, studentA: Session;
const REPORT_DIR = () => join(process.env.REPORT_STORAGE_DIR!, 'reports');

beforeAll(async () => {
  await rm(process.env.REPORT_STORAGE_DIR!, { recursive: true, force: true });
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [admin, faculty1, faculty2, studentA] = await Promise.all([
    login(FX.users.admin.email), login(FX.users.faculty1.email), login(FX.users.faculty2.email), login(FX.users.studentA.email),
  ]);
});

/** Baseline: both projects IN_PROGRESS with a community; one OPEN period with a SUBMITTED update per team; no visits. */
beforeEach(async () => {
  await arrangeFieldWork();
  await withDb(async (db) => {
    await db.execute(sql`TRUNCATE TABLE report_jobs, report_artifacts, reports`); // TRUNCATE is exempt from the row-level immutability trigger
    await db.execute(sql`DELETE FROM faculty_reviews`);
    await db.execute(sql`DELETE FROM weekly_updates WHERE id NOT IN (${FX.updateA}, ${FX.updateB})`);
    await db.execute(sql`UPDATE weekly_updates SET status = 'SUBMITTED', summary = CASE WHEN team_id = ${FX.teamA} THEN 'A summary' ELSE 'B summary' END, submitted_at = now()`);
    await db.execute(sql`DELETE FROM reporting_periods WHERE id <> ${FX.period}`);
    await db.execute(sql`UPDATE reporting_periods SET status = 'OPEN', end_date = now() + interval '6 days' WHERE id = ${FX.period}`);
    await db.execute(sql`UPDATE teams SET created_at = now() - interval '90 days'`);
    await db.execute(sql`INSERT INTO faculty_assignments (team_id, faculty_id) SELECT ${FX.teamA}, id FROM faculty_profiles WHERE user_id = ${FX.users.faculty1.id} ON CONFLICT DO NOTHING`);
  });
});

type ReportJson = { id: string; reportType: string; scope: Record<string, unknown>; generatedAt: string; generatedBy: { role: string; name: string }; dataCutoff: string; schemaVersion: number; rendererVersion: number; artifacts: { format: string; mimeType: string; sizeBytes: number; contentSha256: string }[] };

// HTTP-level requests go to the job endpoint (same auth, CSRF, validation and scope checks; the synchronous POST /api/reports no longer exists).
const post = (s: Session | null, body: unknown) => (s ? mutate('/api/reports/jobs', s, 'POST', body) : call('/api/reports/jobs', { method: 'POST', body }));
const sessionUser = (s: Session) => (s === admin ? FX.users.admin : s === faculty1 ? FX.users.faculty1 : s === faculty2 ? FX.users.faculty2 : FX.users.studentA).id;
const userRowOf = (userId: string) => withDb(async (db) => (await db.select().from(schema.users).where(eq(schema.users.id, userId)))[0]!);
/** Generates a report through the service (what the job worker runs), keeping the idempotency semantics under test. */
const generate = async (s: Session, body: Record<string, unknown>) => createReport(await userRowOf(sessionUser(s)), body as unknown as Parameters<typeof createReport>[1]);
const meta = (s: Session | null, id: string) => call(`/api/reports/${id}`, s ? { session: s } : {});
const file = (s: Session | null, id: string, format: string | null = 'PDF') => call(`/api/reports/${id}/file${format === null ? '' : `?format=${format}`}`, s ? { session: s } : {});
const code = async (res: Response) => ((await res.clone().json()) as { code?: string }).code;
const bytesOf = async (res: Response) => new Uint8Array(await res.arrayBuffer());
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

async function create(s: Session, body: Record<string, unknown> = { reportType: 'TEAM', teamId: FX.teamA }): Promise<ReportJson> {
  return JSON.parse(JSON.stringify((await generate(s, body)).report)) as ReportJson; // JSON round-trip: the shape the API serves
}
const pdfOf = async (s: Session, id: string) => pdfText(await bytesOf(await file(s, id, 'PDF')));
const pptxOf = async (s: Session, id: string) => pptxText(await bytesOf(await file(s, id, 'PPTX')));
const norm = (t: string) => t.replace(/\s+/g, ' ');

const reportRow = async (id: string) => (await rows<{ snapshot: unknown; snapshot_sha256: string; generated_by_user_id: string; team_id: string | null; faculty_id: string | null; report_type: string; schema_version: number; renderer_version: number; generated_at: Date; data_cutoff: Date }>(sql`SELECT * FROM reports WHERE id = ${id}`))[0];
const snapshotOf = async (id: string) => { const s = (await reportRow(id))!.snapshot; return (typeof s === 'string' ? JSON.parse(s) : s) as ReportSnapshot; };
const artifactRows = (id: string) => rows<{ format: string; storage_key: string; size_bytes: number; content_sha256: string; mime_type: string }>(sql`SELECT * FROM report_artifacts WHERE report_id = ${id} ORDER BY format`);
const reportCount = async () => Number((await rows<{ n: number }>(sql`SELECT count(*)::int n FROM reports`))[0]!.n);

describe('authorization', () => {
  it('anonymous callers get 401 on every report route', async () => {
    const r = await create(faculty1);
    expect((await post(null, { reportType: 'TEAM', teamId: FX.teamA })).status).toBe(401);
    expect((await meta(null, r.id)).status).toBe(401);
    expect((await file(null, r.id)).status).toBe(401);
  });

  it('students get 403 on every report route, even for their own team and an existing report', async () => {
    const r = await create(faculty1);
    for (const res of [await post(studentA, { reportType: 'TEAM', teamId: FX.teamA }), await meta(studentA, r.id), await file(studentA, r.id), await file(studentA, r.id, 'PPTX')]) {
      expect(res.status).toBe(403);
      expect(await code(res)).toBe('FORBIDDEN');
    }
    expect(await reportCount()).toBe(1);
  });

  it('faculty can report on their assigned team and only that team', async () => {
    expect((await create(faculty1)).scope).toMatchObject({ kind: 'TEAM', teamId: FX.teamA, teamName: 'Team A', cycleId: FX.cycle, cycleName: 'Test Cycle' });
    const other = await post(faculty1, { reportType: 'TEAM', teamId: FX.teamB });
    expect(other.status).toBe(403);
    expect(await code(other)).toBe('REPORT_ACCESS_DENIED');
  });

  it('a non-admin cannot tell a team that does not exist from a team that is not theirs', async () => {
    const missing = await post(faculty1, { reportType: 'TEAM', teamId: '00000000-0000-4000-8000-00000000dead' });
    const foreign = await post(faculty1, { reportType: 'TEAM', teamId: FX.teamB });
    expect(missing.status).toBe(foreign.status);
    expect(await missing.json()).toEqual(await foreign.json());
  });

  it('admin can report on any team and gets a real 404 for a missing one', async () => {
    expect((await create(admin, { reportType: 'TEAM', teamId: FX.teamB })).scope).toMatchObject({ teamId: FX.teamB });
    const missing = await post(admin, { reportType: 'TEAM', teamId: '00000000-0000-4000-8000-00000000dead' });
    expect(missing.status).toBe(404);
    expect(await code(missing)).toBe('REPORT_SCOPE_INVALID');
  });

  it('mutating without the CSRF token is refused', async () => {
    const res = await call('/api/reports/jobs', { method: 'POST', session: faculty1, body: { reportType: 'TEAM', teamId: FX.teamA } });
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('CSRF_INVALID');
    expect(await reportCount()).toBe(0);
  });

  it('faculty reports: own scope only; another faculty member is denied; admin may choose a faculty member or take every team', async () => {
    const [f1, f2] = await withDb(async (db) => [
      (await db.select().from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, FX.users.faculty1.id)))[0]!,
      (await db.select().from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, FX.users.faculty2.id)))[0]!,
    ]);
    const own = await create(faculty1, { reportType: 'FACULTY' });
    expect(own.scope).toEqual({ kind: 'FACULTY', facultyId: f1.id, facultyName: 'Faculty One' });
    expect(await create(faculty1, { reportType: 'FACULTY', facultyId: f1.id })).toBeTruthy();
    const denied = await post(faculty1, { reportType: 'FACULTY', facultyId: f2.id });
    expect(denied.status).toBe(403);
    expect(await code(denied)).toBe('REPORT_ACCESS_DENIED');

    const all = await create(admin, { reportType: 'FACULTY' });
    expect(all.scope).toEqual({ kind: 'FACULTY', facultyId: null, facultyName: null });
    expect(all.generatedBy).toEqual({ role: 'ADMIN', name: 'Administrator' });
    expect((await create(admin, { reportType: 'FACULTY', facultyId: f2.id })).scope).toMatchObject({ facultyId: f2.id });
    expect((await post(admin, { reportType: 'FACULTY', facultyId: '00000000-0000-4000-8000-00000000dead' })).status).toBe(404);
  });

  it('faculty report contents follow the scope: own teams only; admin gets every team', async () => {
    const own = await create(faculty1, { reportType: 'FACULTY' });
    const ownText = norm(await pdfOf(faculty1, own.id));
    expect(ownText).toContain('Team A');
    for (const secret of ['Team B', 'Project B']) expect(ownText).not.toContain(secret);
    const all = await create(admin, { reportType: 'FACULTY' });
    const allText = norm(await pdfOf(admin, all.id));
    expect(allText).toContain('Team A');
    expect(allText).toContain('Team B');
  });
});

describe('IDOR: reports belong to a scope, not to whoever knows the id', () => {
  it('another faculty member cannot read the metadata or either file of a report; the owner and admin can', async () => {
    const r = await create(faculty1);
    for (const res of [await meta(faculty2, r.id), await file(faculty2, r.id, 'PDF'), await file(faculty2, r.id, 'PPTX')]) {
      expect(res.status).toBe(403);
      expect(await code(res)).toBe('REPORT_ACCESS_DENIED');
      expect(await res.text()).not.toContain('Team A');
    }
    expect((await meta(faculty1, r.id)).status).toBe(200);
    expect((await meta(admin, r.id)).status).toBe(200);
    expect((await file(admin, r.id, 'PPTX')).status).toBe(200);
  });

  it('a missing report id looks exactly like someone else\'s report to a non-admin; admins get a real 404', async () => {
    const r = await create(faculty1);
    const missing = '00000000-0000-4000-8000-00000000dead';
    for (const [a, b] of [[await meta(faculty2, missing), await meta(faculty2, r.id)], [await file(faculty2, missing), await file(faculty2, r.id)]]) {
      expect(a!.status).toBe(b!.status);
      expect(await a!.json()).toEqual(await b!.json());
    }
    const gone = await meta(admin, missing);
    expect(gone.status).toBe(404);
    expect(await code(gone)).toBe('REPORT_NOT_FOUND');
  });

  it('access is re-checked on every read: a faculty member unassigned from the team loses the old report', async () => {
    const r = await create(faculty1);
    expect((await file(faculty1, r.id)).status).toBe(200);
    await withDb(async (db) => { await db.execute(sql`DELETE FROM faculty_assignments WHERE team_id = ${FX.teamA}`); });
    expect((await meta(faculty1, r.id)).status).toBe(403);
    expect((await file(faculty1, r.id)).status).toBe(403);
    expect((await meta(admin, r.id)).status).toBe(200);
  });

  it('a faculty-scope report is visible to its faculty member and admin only', async () => {
    const r = await create(faculty1, { reportType: 'FACULTY' });
    expect((await meta(faculty2, r.id)).status).toBe(403);
    expect((await meta(faculty1, r.id)).status).toBe(200);
    const all = await create(admin, { reportType: 'FACULTY' });
    expect((await meta(faculty1, all.id)).status).toBe(403); // "every team" is an admin-only scope
    expect((await file(faculty1, all.id)).status).toBe(403);
  });
});

describe('input validation', () => {
  const bad: [string, unknown][] = [
    ['no body fields', {}],
    ['unknown report type', { reportType: 'STUDENT', teamId: FX.teamA }],
    ['lower-case report type', { reportType: 'team', teamId: FX.teamA }],
    ['TEAM without a teamId', { reportType: 'TEAM' }],
    ['malformed team id', { reportType: 'TEAM', teamId: 'not-a-uuid' }],
    ['sql-ish team id', { reportType: 'TEAM', teamId: `${FX.teamA}' OR 1=1 --` }],
    ['a facultyId on a TEAM report', { reportType: 'TEAM', teamId: FX.teamA, facultyId: FX.teamA }],
    ['a teamId on a FACULTY report', { reportType: 'FACULTY', teamId: FX.teamA }],
    ['malformed faculty id', { reportType: 'FACULTY', facultyId: '123' }],
    ['unknown format', { reportType: 'TEAM', teamId: FX.teamA, formats: ['DOCX'] }],
    ['empty formats', { reportType: 'TEAM', teamId: FX.teamA, formats: [] }],
    ['repeated formats', { reportType: 'TEAM', teamId: FX.teamA, formats: ['PDF', 'PDF'] }],
    ['formats not an array', { reportType: 'TEAM', teamId: FX.teamA, formats: 'PDF' }],
    ['idempotency key too short', { reportType: 'TEAM', teamId: FX.teamA, idempotencyKey: 'abc' }],
    ['idempotency key with illegal characters', { reportType: 'TEAM', teamId: FX.teamA, idempotencyKey: 'key with spaces and / slashes' }],
    ['idempotency key too long', { reportType: 'TEAM', teamId: FX.teamA, idempotencyKey: 'k'.repeat(129) }],
    ['a client-supplied storage path', { reportType: 'TEAM', teamId: FX.teamA, storageKey: 'reports/../../etc/passwd' }],
    ['a client-supplied artifact path', { reportType: 'TEAM', teamId: FX.teamA, path: '/etc/passwd' }],
  ];
  it.each(bad)('rejects %s with 400 and creates nothing', async (_name, body) => {
    const res = await post(faculty1, body);
    expect(res.status).toBe(400);
    expect(await code(res)).toBe('VALIDATION_FAILED');
    expect(await reportCount()).toBe(0);
  });

  it('rejects a malformed JSON body and malformed ids on the GET routes', async () => {
    const res = await app_postRaw(faculty1, '{not json');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect((await meta(faculty1, 'not-a-uuid')).status).toBe(400);
    expect((await file(faculty1, 'not-a-uuid')).status).toBe(400);
  });

  it('the file route requires a supported format and ignores any path-like parameter', async () => {
    const r = await create(faculty1);
    for (const f of [null, '', 'DOCX', 'XLSX', 'CSV', 'HTML', '../../etc/passwd', 'PDF%00', 'PDF,PPTX']) {
      const res = await file(faculty1, r.id, f);
      expect(res.status, String(f)).toBe(400);
      expect(await code(res)).toBe('REPORT_FORMAT_UNSUPPORTED');
    }
    const ok = await call(`/api/reports/${r.id}/file?format=PDF&path=/etc/passwd&key=reports/x`, { session: faculty1 });
    expect(ok.status).toBe(200);
    expect(Buffer.from(await bytesOf(ok)).subarray(0, 5).toString()).toBe('%PDF-');
    expect((await file(faculty1, r.id, 'pdf')).status).toBe(200); // case-insensitive
  });

  it('asking for one format creates just that artifact; the other is REPORT_ARTIFACT_NOT_FOUND', async () => {
    const r = await create(faculty1, { reportType: 'TEAM', teamId: FX.teamA, formats: ['PPTX'] });
    expect(r.artifacts.map((a) => a.format)).toEqual(['PPTX']);
    expect((await file(faculty1, r.id, 'PPTX')).status).toBe(200);
    const res = await file(faculty1, r.id, 'PDF');
    expect(res.status).toBe(404);
    expect(await code(res)).toBe('REPORT_ARTIFACT_NOT_FOUND');
  });
});

describe('creation, persistence and retrieval', () => {
  it('creates a report with full audit metadata and exposes nothing about storage', async () => {
    const before = Date.now();
    const r = await create(faculty1);
    expect(r).toMatchObject({ reportType: 'TEAM', schemaVersion: 1, rendererVersion: 1, generatedBy: { role: 'FACULTY', name: 'Faculty One' } });
    expect(r.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(Date.parse(r.generatedAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(Date.parse(r.dataCutoff)).toBeGreaterThanOrEqual(Date.parse(r.generatedAt) - 1);
    expect(Date.parse(r.dataCutoff) - Date.parse(r.generatedAt)).toBeLessThan(10_000);
    expect(r.artifacts.map((a) => a.format)).toEqual(['PDF', 'PPTX']);
    for (const a of r.artifacts) { expect(a.sizeBytes).toBeGreaterThan(0); expect(a.contentSha256).toMatch(/^[0-9a-f]{64}$/); }
    const json = JSON.stringify(r);
    for (const leak of ['storage', 'reports/', process.env.REPORT_STORAGE_DIR!, 'payload', 'snapshot']) expect(json).not.toContain(leak);
  });

  it('persists the report row, the immutable snapshot and one artifact row per format', async () => {
    const r = await create(faculty1);
    const row = (await reportRow(r.id))!;
    expect(row).toMatchObject({ generated_by_user_id: FX.users.faculty1.id, team_id: FX.teamA, faculty_id: null, report_type: 'TEAM', schema_version: 1, renderer_version: 1 });
    expect(new Date(row.generated_at).toISOString()).toBe(r.generatedAt);
    expect(new Date(row.data_cutoff).toISOString()).toBe(r.dataCutoff);
    const snapshot = await snapshotOf(r.id);
    expect(snapshot).toMatchObject({ reportId: r.id, reportType: 'TEAM', schemaVersion: 1, generatedAt: r.generatedAt, dataCutoff: r.dataCutoff, generatedBy: { role: 'FACULTY', name: 'Faculty One' } });
    expect(row.snapshot_sha256).toBe(sha(canonicalJson(snapshot))); // verifiable from what the database stores
    const arts = await artifactRows(r.id);
    expect(arts.map((a) => a.format)).toEqual(['PDF', 'PPTX']);
    for (const a of arts) {
      expect(a.storage_key).toMatch(/^reports\/[0-9a-f-]{36}$/);
      const stored = await getReportStorage().get(a.storage_key);
      expect(stored!.length).toBe(a.size_bytes);
      expect(sha(stored!)).toBe(a.content_sha256);
    }
  });

  it('metadata can be fetched again and matches; it never carries the snapshot payload', async () => {
    const r = await create(faculty1);
    const res = await meta(faculty1, r.id);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { report: ReportJson };
    expect(body.report).toEqual(r);
    expect(JSON.stringify(body)).not.toContain('Project A');
  });

  it('serves each artifact as an attachment with the right type, a safe name and no caching', async () => {
    const r = await create(faculty1);
    const pdf = await file(faculty1, r.id, 'PDF');
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(pdf.headers.get('content-disposition')).toMatch(/^attachment; filename="team-report-team-a-\d{8}\.pdf"$/);
    expect(pdf.headers.get('x-content-type-options')).toBe('nosniff');
    expect(pdf.headers.get('cache-control')).toBe('no-store');
    const pdfBytes = await bytesOf(pdf);
    expect(Buffer.from(pdfBytes).subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.headers.get('content-length')).toBe(String(pdfBytes.length));
    expect(sha(pdfBytes)).toBe(r.artifacts.find((a) => a.format === 'PDF')!.contentSha256);

    const pptx = await file(faculty1, r.id, 'PPTX');
    expect(pptx.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.presentationml.presentation');
    expect(pptx.headers.get('content-disposition')).toMatch(/^attachment; filename="team-report-team-a-\d{8}\.pptx"$/);
    const pptxBytes = await bytesOf(pptx);
    expect([...pptxBytes.subarray(0, 2)]).toEqual([0x50, 0x4b]); // zip container
    expect(sha(pptxBytes)).toBe(r.artifacts.find((a) => a.format === 'PPTX')!.contentSha256);
  });

  it('the artifact can be rebuilt byte-for-byte from the stored snapshot alone (PDF is a pure function of it)', async () => {
    const r = await create(faculty1);
    const snapshot = await snapshotOf(r.id);
    const rebuilt = await rendererFor(snapshot.schemaVersion, 'PDF')(snapshot);
    expect(sha(rebuilt)).toBe(r.artifacts.find((a) => a.format === 'PDF')!.contentSha256);
    expect(Buffer.from(await bytesOf(await file(faculty1, r.id, 'PDF'))).equals(Buffer.from(rebuilt))).toBe(true);
  });

  it('reflects the domain: team, project, community, members, faculty, weekly update in both artifacts', async () => {
    const r = await create(faculty1);
    for (const text of [norm(await pdfOf(faculty1, r.id)), norm(await pptxOf(faculty1, r.id))]) {
      for (const expected of ['Team A', 'Project A', 'Approved project A'.replace('Approved ', ''), 'Community A', 'Village A', 'Student A', 'T-STU-A', 'Faculty One', 'In progress', 'Week 1', 'A summary', r.id]) {
        expect(text, expected).toContain(expected);
      }
    }
  });

  it('PDF and PPTX of one report carry the same facts', async () => {
    const v = await makeVisit(studentA, FX.projectA, { title: 'Pump inspection' });
    await makeEvidence(studentA, v, { name: 'pump.png', fields: { caption: 'The pump' } });
    const r = await create(faculty1);
    const [pdf, pptx] = [norm(await pdfOf(faculty1, r.id)), norm(await pptxOf(faculty1, r.id))];
    for (const f of ['Pump inspection', 'pump.png', 'The pump', 'Student A', 'Project A', 'Team A', 'Community A']) {
      expect(pdf).toContain(f);
      expect(pptx).toContain(f);
    }
  });
});

describe('snapshot semantics', () => {
  it('a report keeps representing the state it was generated from; a new report shows the new state', async () => {
    // State A
    const visitA = await makeVisit(studentA, FX.projectA, { title: 'Visit before the report' });
    const r1 = await create(faculty1);
    const r1Pdf = await bytesOf(await file(faculty1, r1.id, 'PDF'));
    const r1Pptx = await bytesOf(await file(faculty1, r1.id, 'PPTX'));
    const snap1 = canonicalJson(await snapshotOf(r1.id));
    expect(norm(await pdfOf(faculty1, r1.id))).toContain('A summary');

    // State B: edit the weekly update, rename the project, add a visit and evidence, add a second reporting period with an update
    await withDb(async (db) => {
      await db.execute(sql`UPDATE weekly_updates SET summary = 'A summary CHANGED AFTER' WHERE id = ${FX.updateA}`);
      await db.execute(sql`UPDATE projects SET title = 'Project A renamed' WHERE id = ${FX.projectA}`);
      await db.execute(sql`INSERT INTO reporting_periods (id, cycle_id, week_number, start_date, end_date, status) VALUES ('00000000-0000-4000-8000-000000000121', ${FX.cycle}, 'Week 2', now() - interval '1 day', now() + interval '6 days', 'OPEN')`);
      await db.execute(sql`INSERT INTO weekly_updates (team_id, reporting_period_id, summary, work_completed, next_steps, status, submitted_at) VALUES (${FX.teamA}, '00000000-0000-4000-8000-000000000121', 'Second week summary', 'w', 'n', 'SUBMITTED', now())`);
    });
    const visitB = await makeVisit(studentA, FX.projectA, { title: 'Visit after the report' });
    await makeEvidence(studentA, visitB, { name: 'after.png' });
    expect(visitA).not.toBe(visitB);

    // The old report is untouched, byte for byte and in the database.
    expect((await meta(faculty1, r1.id)).status).toBe(200);
    expect(Buffer.from(await bytesOf(await file(faculty1, r1.id, 'PDF'))).equals(Buffer.from(r1Pdf))).toBe(true);
    expect(Buffer.from(await bytesOf(await file(faculty1, r1.id, 'PPTX'))).equals(Buffer.from(r1Pptx))).toBe(true);
    expect(canonicalJson(await snapshotOf(r1.id))).toBe(snap1);
    const old = norm(await pdfOf(faculty1, r1.id));
    expect(old).toContain('A summary');
    expect(old).toContain('Visit before the report');
    for (const later of ['CHANGED AFTER', 'Project A renamed', 'Visit after the report', 'after.png', 'Second week summary', 'Week 2']) expect(old).not.toContain(later);
    expect((await snapshotOf(r1.id)).payload).toMatchObject({ weekly: { summary: { expected: 1 } }, fieldWork: { visitCount: 1, evidenceCount: 0 } });

    // A new report represents state B.
    const r2 = await create(faculty1);
    expect(r2.id).not.toBe(r1.id);
    const fresh = norm(await pdfOf(faculty1, r2.id));
    for (const now of ['A summary CHANGED AFTER', 'Project A renamed', 'Visit after the report', 'after.png', 'Second week summary', 'Week 2']) expect(fresh).toContain(now);
    expect((await snapshotOf(r2.id)).payload).toMatchObject({ weekly: { summary: { expected: 2 } }, fieldWork: { visitCount: 2, evidenceCount: 1 } });
    // and the first one is still there, unchanged, next to it
    expect(Date.parse(r2.dataCutoff)).toBeGreaterThan(Date.parse(r1.dataCutoff));
    expect(norm(await pdfOf(faculty1, r1.id))).toBe(old);
  });

  it('every read of one report sees one consistent database snapshot', async () => {
    // Writers commit while reports are generated; each report must be internally consistent (counts match listed rows).
    const v = await makeVisit(studentA, FX.projectA, { title: 'Seed visit' });
    const writer = (async () => {
      for (let i = 0; i < 6; i++) await makeEvidence(studentA, v, { name: `churn-${i}.png`, bytes: fileBytes.png(32 + i) });
    })();
    const reports = await Promise.all([create(faculty1), create(faculty1), create(faculty1)]);
    await writer;
    for (const r of reports) {
      const s = (await snapshotOf(r.id)).payload as { fieldWork: { evidenceCount: number; visits: { evidence: unknown[] }[] } };
      expect(s.fieldWork.visits.flatMap((x) => x.evidence).length).toBe(s.fieldWork.evidenceCount);
    }
  });
});

describe('confidentiality', () => {
  it('draft weekly update text appears in neither artifact nor the stored snapshot; submitted text does', async () => {
    await withDb(async (db) => {
      await db.execute(sql`INSERT INTO reporting_periods (id, cycle_id, week_number, start_date, end_date, status) VALUES ('00000000-0000-4000-8000-000000000122', ${FX.cycle}, 'Week 9', now() - interval '20 days', now() - interval '13 days', 'CLOSED')`);
      await db.execute(sql`INSERT INTO weekly_updates (team_id, reporting_period_id, summary, work_completed, challenges, next_steps, status) VALUES (${FX.teamA}, '00000000-0000-4000-8000-000000000122', 'TOPSECRET-DRAFT-SUMMARY', 'TOPSECRET-DRAFT-WORK', 'TOPSECRET-DRAFT-CHALLENGE', 'TOPSECRET-DRAFT-NEXT', 'DRAFT')`);
    });
    for (const s of [faculty1, admin]) {
      const r = await create(s);
      const texts = [await pdfOf(s, r.id), await pptxOf(s, r.id), JSON.stringify((await reportRow(r.id))!.snapshot)];
      for (const t of texts) {
        expect(t).not.toContain('TOPSECRET');
        expect(norm(t)).toContain('A summary');
      }
      expect(norm(texts[0]!)).toContain('draft exists but has not been submitted');
    }
  });

  it('soft-deleted evidence never appears; live evidence does', async () => {
    const v = await makeVisit(studentA, FX.projectA, { title: 'Evidence visit' });
    await makeEvidence(studentA, v, { name: 'keep-me.png' });
    const gone = await makeEvidence(studentA, v, { name: 'delete-me-please.png' });
    expect((await mutate(`/api/evidence/${gone}`, studentA, 'DELETE')).status).toBe(200);
    for (const s of [faculty1, admin]) {
      const r = await create(s);
      const texts = [await pdfOf(s, r.id), await pptxOf(s, r.id), JSON.stringify((await reportRow(r.id))!.snapshot)];
      for (const t of texts) {
        expect(t).not.toContain('delete-me-please');
        expect(t).toContain('keep-me.png');
      }
      expect((await snapshotOf(r.id)).payload).toMatchObject({ fieldWork: { evidenceCount: 1 } });
    }
  });

  it('reports contain metadata only: no storage keys, content hashes or evidence bytes', async () => {
    const v = await makeVisit(studentA, FX.projectA);
    const bytes = fileBytes.png(2000);
    const id = await makeEvidence(studentA, v, { bytes, name: 'meta.png', fields: { latitude: '12.5', longitude: '77.5', locationSource: 'DEVICE' } });
    const evRow = (await rows<{ storage_key: string; content_sha256: string }>(sql`SELECT storage_key, content_sha256 FROM evidence WHERE id = ${id}`))[0]!;
    const r = await create(faculty1);
    const snapshotJson = JSON.stringify((await reportRow(r.id))!.snapshot);
    const text = norm(await pdfOf(faculty1, r.id));
    expect(snapshotJson).not.toContain(evRow.storage_key);
    expect(snapshotJson).not.toContain(evRow.content_sha256);
    expect(text).not.toContain(evRow.content_sha256);
    expect(text).toContain('12.50000, 77.50000 (device)');
    expect(text).toContain('asserted by the uploader');
  });
});

describe('review information', () => {
  it('shows the reviewer, outcome and remarks of the current submission', async () => {
    const res = await mutate(`/api/weekly-updates/${FX.updateA}/review`, faculty1, 'POST', { remarks: 'Solid work, keep going', status: 'REVIEWED' });
    expect(res.status).toBe(200);
    const r = await create(faculty1);
    const text = norm(await pdfOf(faculty1, r.id));
    for (const e of ['Review Summary', 'Solid work, keep going', 'Faculty One', 'Outcome Reviewed']) expect(text).toContain(e);
    expect(norm(await pptxOf(faculty1, r.id))).toContain('Solid work, keep going');
  });
});

describe('idempotency and concurrency', () => {
  const key = (n: string) => `idem-${n}-${'0'.repeat(10)}`;

  it('without a key every request is a new report', async () => {
    const [a, b] = [await create(faculty1), await create(faculty1)];
    expect(a.id).not.toBe(b.id);
    expect(await reportCount()).toBe(2);
  });

  it('replaying a key returns the original report and creates nothing new', async () => {
    const body = { reportType: 'TEAM', teamId: FX.teamA, idempotencyKey: key('replay') };
    const first = await generate(faculty1, body);
    expect(first.replay).toBe(false);
    const second = await generate(faculty1, body);
    expect(second.replay).toBe(true);
    expect(second.report).toEqual(first.report);
    expect(await reportCount()).toBe(1);
    expect((await artifactRows(first.report.id)).length).toBe(2);
  });

  it('a replay is returned unchanged even if the data has changed since (no silent regeneration)', async () => {
    const body = { reportType: 'TEAM', teamId: FX.teamA, idempotencyKey: key('stale') };
    const a = (await generate(faculty1, body)).report;
    await withDb(async (db) => { await db.execute(sql`UPDATE projects SET title = 'Changed title' WHERE id = ${FX.projectA}`); });
    const b = (await generate(faculty1, body)).report;
    expect(b.id).toBe(a.id);
    expect(norm(await pdfOf(faculty1, b.id))).not.toContain('Changed title');
  });

  it('reusing a key for a different request is a conflict', async () => {
    await generate(faculty1, { reportType: 'TEAM', teamId: FX.teamA, idempotencyKey: key('conflict') });
    for (const other of [{ reportType: 'FACULTY' }, { reportType: 'TEAM', teamId: FX.teamA, formats: ['PDF'] }]) {
      const err = await generate(faculty1, { ...other, idempotencyKey: key('conflict') }).catch((e) => e);
      expect(err).toBeInstanceOf(HttpError);
      expect(err).toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
    }
    expect(await reportCount()).toBe(1);
  });

  it('keys are per user: two users with the same key get independent reports', async () => {
    const k = key('shared');
    const a = (await generate(admin, { reportType: 'TEAM', teamId: FX.teamA, idempotencyKey: k })).report;
    const b = (await generate(faculty1, { reportType: 'TEAM', teamId: FX.teamA, idempotencyKey: k })).report;
    expect(a.id).not.toBe(b.id);
    // and one user's key can never reveal another's report
    expect((await meta(faculty2, a.id)).status).toBe(403);
  });

  it('formats given in a different order are the same request', async () => {
    const k = key('order');
    const a = await generate(faculty1, { reportType: 'TEAM', teamId: FX.teamA, formats: ['PPTX', 'PDF'], idempotencyKey: k });
    const b = await generate(faculty1, { reportType: 'TEAM', teamId: FX.teamA, formats: ['PDF', 'PPTX'], idempotencyKey: k });
    expect([a.replay, b.replay]).toEqual([false, true]);
  });

  it('simultaneous requests with one key (a double click) yield exactly one report and leave no orphan files', async () => {
    const body = { reportType: 'TEAM', teamId: FX.teamA, idempotencyKey: key('race') };
    const before = new Set(await readdir(REPORT_DIR()).catch(() => []));
    const results = await Promise.all(Array.from({ length: 6 }, () => generate(faculty1, body)));
    expect(results.map((r) => r.replay).sort()).toEqual([false, true, true, true, true, true]);
    const ids = new Set(results.map((r) => r.report.id));
    expect(ids.size).toBe(1);
    expect(await reportCount()).toBe(1);
    const id = [...ids][0]!;
    expect((await artifactRows(id)).length).toBe(2);
    // every file in storage belongs to a persisted artifact: losers cleaned up after themselves
    const known = new Set((await rows<{ storage_key: string }>(sql`SELECT storage_key FROM report_artifacts`)).map((r) => r.storage_key.split('/')[1]));
    const created = (await readdir(REPORT_DIR())).filter((f) => !before.has(f));
    for (const f of created) expect(known.has(f), `orphan file ${f}`).toBe(true);
    // the surviving artifacts are intact
    expect((await file(faculty1, id, 'PDF')).status).toBe(200);
    expect((await file(faculty1, id, 'PPTX')).status).toBe(200);
  });

  it('simultaneous requests without a key each get their own consistent report', async () => {
    const results = await Promise.all(Array.from({ length: 4 }, () => generate(faculty1, { reportType: 'TEAM', teamId: FX.teamA })));
    expect(results.every((r) => !r.replay)).toBe(true);
    const ids = results.map((r) => r.report.id);
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect((await file(faculty1, id, 'PDF')).status).toBe(200);
  });
});

describe('failure handling and artifact integrity', () => {
  const userRow = (userId: string) => withDb(async (db) => (await db.select().from(schema.users).where(eq(schema.users.id, userId)))[0]!);

  class RecordingStorage implements ArtifactStorage {
    readonly objects = new Map<string, Uint8Array>();
    puts = 0;
    constructor(private readonly failOnPut?: number) {}
    async put(key: string, data: Uint8Array) { this.puts++; if (this.failOnPut === this.puts) throw new Error('disk full: /secret/internal/path'); this.objects.set(key, data); }
    async get(key: string) { return this.objects.get(key) ?? null; }
    async delete(key: string) { this.objects.delete(key); }
    async exists(key: string) { return this.objects.has(key); }
  }

  it('a storage failure yields REPORT_GENERATION_FAILED without internals, no row and no leftover blob', async () => {
    const storage = new RecordingStorage(2); // PDF stored, PPTX fails
    const err = await createReport(await userRow(FX.users.faculty1.id), { reportType: 'TEAM', teamId: FX.teamA }, { storage }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 500, code: 'REPORT_GENERATION_FAILED' });
    expect(err.message).not.toContain('secret');
    expect(storage.puts).toBe(2);
    expect(storage.objects.size).toBe(0); // the PDF written before the failure was removed
    expect(await reportCount()).toBe(0);
  });

  it('a successful generation stores exactly the artifacts it records (injected storage)', async () => {
    const storage = new RecordingStorage();
    const { report, replay } = await createReport(await userRow(FX.users.faculty1.id), { reportType: 'TEAM', teamId: FX.teamA, formats: ['PDF'] }, { storage });
    expect(replay).toBe(false);
    expect(report.artifacts.map((a) => a.format)).toEqual(['PDF']);
    const arts = await artifactRows(report.id);
    expect([...storage.objects.keys()]).toEqual(arts.map((a) => a.storage_key));
  });

  it('a missing artifact file is REPORT_ARTIFACT_NOT_FOUND with no path in the response', async () => {
    const r = await create(faculty1);
    const [pdf] = await artifactRows(r.id);
    await getReportStorage().delete(pdf!.storage_key);
    const res = await file(faculty1, r.id, 'PDF');
    expect(res.status).toBe(404);
    expect(await code(res)).toBe('REPORT_ARTIFACT_NOT_FOUND');
    const text = await res.text();
    expect(text).not.toContain(pdf!.storage_key);
    expect(text).not.toContain(process.env.REPORT_STORAGE_DIR!);
    expect((await file(faculty1, r.id, 'PPTX')).status).toBe(200); // the other artifact is unaffected
  });

  it('a tampered artifact is never served', async () => {
    const r = await create(faculty1);
    const pdf = (await artifactRows(r.id))[0]!;
    const original = (await getReportStorage().get(pdf.storage_key))!;
    await getReportStorage().delete(pdf.storage_key);
    const forged = new Uint8Array(original); forged[forged.length - 10] = (forged[forged.length - 10] ?? 0) ^ 0xff;
    await getReportStorage().put(pdf.storage_key, forged);
    const res = await file(faculty1, r.id, 'PDF');
    expect(res.status).toBe(404);
    expect(await code(res)).toBe('REPORT_ARTIFACT_NOT_FOUND');
  });
});

describe('immutability', () => {
  it('the API offers no way to change or delete a report', async () => {
    const r = await create(faculty1);
    for (const method of ['PATCH', 'PUT', 'DELETE', 'POST']) {
      for (const s of [faculty1, admin]) {
        const res = await mutate(`/api/reports/${r.id}`, s, method, { reportType: 'FACULTY' });
        expect([404, 405], `${method} ${s === admin ? 'admin' : 'faculty'}`).toContain(res.status);
      }
    }
    expect((await meta(faculty1, r.id)).status).toBe(200);
    expect(await reportCount()).toBe(1);
  });

  it('the database refuses UPDATE and DELETE on reports and artifacts, even for direct SQL', async () => {
    const r = await create(faculty1);
    const run = (q: ReturnType<typeof sql>) => withDb(async (db) => { await db.execute(q); });
    await expect(run(sql`UPDATE reports SET snapshot = '{}'::jsonb WHERE id = ${r.id}`)).rejects.toThrow(/immutable/);
    await expect(run(sql`UPDATE reports SET generated_at = now() WHERE id = ${r.id}`)).rejects.toThrow(/immutable/);
    await expect(run(sql`DELETE FROM reports WHERE id = ${r.id}`)).rejects.toThrow(/immutable/);
    await expect(run(sql`UPDATE report_artifacts SET storage_key = 'reports/x' WHERE report_id = ${r.id}`)).rejects.toThrow(/immutable/);
    await expect(run(sql`DELETE FROM report_artifacts WHERE report_id = ${r.id}`)).rejects.toThrow(/immutable/);
    expect(await reportCount()).toBe(1);
    expect((await artifactRows(r.id)).length).toBe(2);
  });

  it('the database enforces the scope shape and artifact uniqueness', async () => {
    const r = await create(faculty1);
    const run = (q: ReturnType<typeof sql>) => withDb(async (db) => { await db.execute(q); });
    const id = '00000000-0000-4000-8000-0000000000aa';
    await expect(run(sql`INSERT INTO reports (id, report_type, team_id, faculty_id, generated_by_user_id, generated_at, data_cutoff, schema_version, renderer_version, snapshot, snapshot_sha256, request_fingerprint) VALUES (${id}, 'TEAM', NULL, NULL, ${FX.users.admin.id}, now(), now(), 1, 1, '{}'::jsonb, 'x', 'y')`)).rejects.toThrow();
    await expect(run(sql`INSERT INTO report_artifacts (report_id, format, mime_type, size_bytes, content_sha256, storage_key) VALUES (${r.id}, 'PDF', 'application/pdf', 5, 'x', 'reports/other')`)).rejects.toThrow();
  });
});

describe('schema versioning', () => {
  it('stores the schema and renderer version so old snapshots stay interpretable', async () => {
    const r = await create(faculty1);
    expect(r.schemaVersion).toBe(1);
    expect((await snapshotOf(r.id)).schemaVersion).toBe(1);
    expect((await reportRow(r.id))!.schema_version).toBe(1);
  });
});

// A raw (non-JSON) POST body, as a hostile or broken client would send.
async function app_postRaw(s: Session, raw: string) {
  const { app } = await import('../../src/app');
  return app.request('https://api.service-learning.test/api/reports', {
    method: 'POST', headers: { Origin: 'https://app.service-learning.test', Cookie: s.cookie, 'X-CSRF-Token': s.csrf, 'Content-Type': 'application/json' }, body: raw,
  });
}
// (type re-export so ReportDto is referenced by the service contract tests above)
export type { ReportDto };
