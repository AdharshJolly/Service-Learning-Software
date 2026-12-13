import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from '@service-learning/db';
import { EVIDENCE_MAX_BYTES_BY_KIND, EVIDENCE_MAX_PER_VISIT } from '@service-learning/validation';
import { resetAndSeed, FX, setProjectStatus, withDb } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';
import { TEST_EVIL_ORIGIN } from '../support/test-url';
import { createStudent } from '../support/domain';
import { arrangeFieldWork, code, evidenceCount, evidenceRow, fileBytes, makeEvidence, makeVisit, upload } from '../support/field-work';

const PHOTO_MAX = EVIDENCE_MAX_BYTES_BY_KIND.PHOTO;

let admin: Session, faculty1: Session, faculty2: Session, studentA: Session, studentB: Session;
let visitA: string, visitB: string;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [admin, faculty1, faculty2, studentA, studentB] = await Promise.all([
    login(FX.users.admin.email), login(FX.users.faculty1.email), login(FX.users.faculty2.email),
    login(FX.users.studentA.email), login(FX.users.studentB.email),
  ]);
});

beforeEach(async () => {
  await arrangeFieldWork();
  visitA = await makeVisit(studentA, FX.projectA);
  visitB = await makeVisit(studentB, FX.projectB);
});

const MISSING = '00000000-0000-4000-8000-0000000fffff';
const file = (s: Session, id: string) => call(`/api/evidence/${id}/file`, { session: s });
const del = (s: Session, id: string) => mutate(`/api/evidence/${id}`, s, 'DELETE');
const storedFiles = async () => (await readdir(join(process.env.EVIDENCE_STORAGE_DIR!, 'evidence')).catch(() => [] as string[])).length;
const visitDetail = async (s: Session, id: string) =>
  (await (await call(`/api/field-visits/${id}`, { session: s })).json()) as { visit: { evidence: { id: string; storageKey?: string; contentSha256?: string }[] } };

describe('upload: accepted files', () => {
  it('replays an offline photo without a second row or stored object', async () => {
    const clientId = crypto.randomUUID();
    const bytes = fileBytes.png();
    const before = await storedFiles();
    const [first, retry] = await Promise.all([
      upload(studentA, visitA, { bytes, fields: { clientId } }),
      upload(studentA, visitA, { bytes, fields: { clientId } }),
    ]);
    expect(first.status).toBe(200);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(await first.json());
    expect(await evidenceCount(visitA)).toBe(1);
    expect(await storedFiles()).toBe(before + 1);
    expect((await upload(studentA, visitA, { fields: { clientId } })).status).toBe(409);
    expect((await upload(studentB, visitB, { bytes, fields: { clientId } })).status).toBe(409);
  });
  it.each([
    ['png', fileBytes.png, 'image/png', 'PHOTO'],
    ['jpeg', fileBytes.jpeg, 'image/jpeg', 'PHOTO'],
    ['webp', fileBytes.webp, 'image/webp', 'PHOTO'],
    ['pdf', fileBytes.pdf, 'application/pdf', 'DOCUMENT'],
  ] as const)('%s is accepted, classified from its bytes, stored, and served back byte-for-byte', async (_n, make, mime, type) => {
    const bytes = make(200);
    const res = await upload(studentA, visitA, { bytes, type: mime, name: `evidence.${_n}`, fields: { caption: '  Group photo ' } });
    expect(res.status).toBe(200);
    const { evidence } = (await res.json()) as { evidence: Record<string, unknown> };
    expect(evidence).toMatchObject({ type, mimeType: mime, sizeBytes: 200 + (_n === 'png' ? 8 : _n === 'jpeg' ? 4 : _n === 'webp' ? 12 : 9), caption: 'Group photo', visitId: visitA });
    // Internals never leak.
    expect(evidence).not.toHaveProperty('storageKey');
    expect(evidence).not.toHaveProperty('contentSha256');

    const dl = await file(studentA, evidence.id as string);
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-type')).toBe(mime);
    expect(dl.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(dl.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(bytes);
  });

  it('a hostile client file name is reduced to a harmless display name; the storage key is server-generated', async () => {
    const id = await makeEvidence(studentA, visitA, { name: '../../etc/passwd\u0000.png' });
    const row = (await evidenceRow(id))!;
    expect(row.file_name).not.toMatch(/[\\/\u0000]/);
    expect(row.file_name).toBe('passwd.png');
    expect(row.storage_key).toMatch(/^evidence\/[0-9a-f-]{36}$/);
  });

  it('records optional client-asserted location with an explicit source', async () => {
    const id = await makeEvidence(studentA, visitA, { fields: { latitude: '12.9716', longitude: '77.5946', locationSource: 'DEVICE', capturedAt: new Date(Date.now() - 60_000).toISOString() } });
    expect(await evidenceRow(id)).toMatchObject({ latitude: 12.9716, longitude: 77.5946, location_source: 'DEVICE' });
    const none = await evidenceRow(await makeEvidence(studentA, visitA));
    expect(none).toMatchObject({ latitude: null, longitude: null, location_source: null });
  });

  it('attached evidence is listed on the visit and the project list', async () => {
    const id = await makeEvidence(studentA, visitA);
    expect((await visitDetail(studentA, visitA)).visit.evidence.map((e) => e.id)).toEqual([id]);
    const list = (await (await call(`/api/projects/${FX.projectA}/field-visits`, { session: faculty1 })).json()) as { visits: { evidence: { id: string }[] }[] };
    expect(list.visits[0]!.evidence.map((e) => e.id)).toEqual([id]);
  });
});

describe('upload: validation', () => {
  const rejected = async (res: Response, status: number, c: string) => {
    expect(res.status).toBe(status);
    expect(await code(res)).toBe(c);
    expect(await evidenceCount(visitA)).toBe(0);
  };

  it('requires a non-empty file part', async () => {
    await rejected(await upload(studentA, visitA, { omitFile: true }), 400, 'FILE_REQUIRED');
    await rejected(await upload(studentA, visitA, { bytes: new Uint8Array(0) }), 400, 'FILE_REQUIRED');
    const json = await mutate(`/api/field-visits/${visitA}/evidence`, studentA, 'POST', { file: 'abc' });
    expect(json.status).toBe(400);
  });

  it.each([
    ['plain text', fileBytes.text, 'text/plain', 'notes.txt'],
    ['HTML', fileBytes.html, 'text/html', 'page.html'],
    ['SVG (scriptable)', fileBytes.svg, 'image/svg+xml', 'logo.svg'],
    ['text renamed to .png and declared image/png', fileBytes.text, 'image/png', 'photo.png'],
    ['an empty-typed text file', fileBytes.text, '', 'x'],
  ])('rejects %s (415 UNSUPPORTED_FILE_TYPE) based on content, not name or declared type', async (_n, make, type, name) => {
    await rejected(await upload(studentA, visitA, { bytes: make(), type, name }), 415, 'UNSUPPORTED_FILE_TYPE');
  });

  it('rejects a file whose declared type contradicts its content', async () => {
    await rejected(await upload(studentA, visitA, { bytes: fileBytes.png(), type: 'application/pdf', name: 'x.pdf' }), 415, 'UNSUPPORTED_FILE_TYPE');
    await rejected(await upload(studentA, visitA, { bytes: fileBytes.pdf(), type: 'image/jpeg', name: 'x.jpg' }), 415, 'UNSUPPORTED_FILE_TYPE');
  });

  it('rejects oversized files (413 FILE_TOO_LARGE) and stores nothing', async () => {
    const before = await storedFiles();
    const exactlyOver = fileBytes.png(PHOTO_MAX - 8 + 1);
    await rejected(await upload(studentA, visitA, { bytes: exactlyOver }), 413, 'FILE_TOO_LARGE');
    await rejected(await upload(studentA, visitA, { bytes: fileBytes.png(PHOTO_MAX + 200_000) }), 413, 'FILE_TOO_LARGE');
    expect(await storedFiles()).toBe(before);
  });

  it('accepts a file of exactly the maximum size', async () => {
    const res = await upload(studentA, visitA, { bytes: fileBytes.png(PHOTO_MAX - 8) });
    expect(res.status).toBe(200);
  });

  it.each([
    ['latitude out of range', { latitude: '91', longitude: '10', locationSource: 'MANUAL' }],
    ['latitude below range', { latitude: '-90.0001', longitude: '10', locationSource: 'MANUAL' }],
    ['longitude out of range', { latitude: '10', longitude: '-181', locationSource: 'MANUAL' }],
    ['latitude without longitude', { latitude: '10', locationSource: 'MANUAL' }],
    ['longitude without latitude', { longitude: '10', locationSource: 'MANUAL' }],
    ['coordinates without a source', { latitude: '10', longitude: '10' }],
    ['a source without coordinates', { locationSource: 'DEVICE' }],
    ['an unknown source', { latitude: '10', longitude: '10', locationSource: 'GPS_VERIFIED' }],
    ['non-numeric coordinates', { latitude: 'abc', longitude: '10', locationSource: 'MANUAL' }],
    ['a future capture time', { capturedAt: new Date(Date.now() + 86_400_000).toISOString() }],
    ['an invalid capture time', { capturedAt: 'yesterday-ish' }],
    ['an over-long caption', { caption: 'x'.repeat(1001) }],
    ['an unknown form field (visit/project smuggling)', { visitId: visitB }],
    ['an unknown form field (uploader smuggling)', { uploadedById: FX.users.studentB.id }],
  ])('rejects %s (400 VALIDATION_FAILED)', async (_n, fields) => {
    await rejected(await upload(studentA, visitA, { fields }), 400, 'VALIDATION_FAILED');
  });

  it('accepts boundary coordinates', async () => {
    for (const [lat, lng] of [['90', '180'], ['-90', '-180'], ['0', '0']]) {
      const res = await upload(studentA, visitA, { fields: { latitude: lat!, longitude: lng!, locationSource: 'MANUAL' } });
      expect(res.status).toBe(200);
    }
  });
});

describe('upload: authorization, relationships and request security', () => {
  it('Evidence A + Visit B / Student A + Visit B: a student cannot attach to another team\'s visit; no blob is written', async () => {
    const before = await storedFiles();
    expect((await upload(studentA, visitB)).status).toBe(403);
    expect((await upload(studentB, visitA)).status).toBe(403);
    expect((await upload(studentA, MISSING)).status).toBe(403);
    expect(await evidenceCount(visitA)).toBe(0);
    expect(await evidenceCount(visitB)).toBe(0);
    expect(await storedFiles()).toBe(before);
  });

  it('faculty (even assigned), admin and anonymous callers cannot upload', async () => {
    expect((await upload(faculty1, visitA)).status).toBe(403);
    expect((await upload(admin, visitA)).status).toBe(403);
    expect((await upload(null, visitA)).status).toBe(401);
  });

  it('CSRF and Origin protections apply to uploads', async () => {
    const noCsrf = await upload(studentA, visitA, { csrf: null });
    expect(noCsrf.status).toBe(403);
    expect(await code(noCsrf)).toBe('CSRF_INVALID');
    expect((await upload(studentA, visitA, { csrf: 'x'.repeat(40) })).status).toBe(403);
    expect((await upload(studentA, visitA, { origin: TEST_EVIL_ORIGIN })).status).toBe(403);
    expect(await evidenceCount(visitA)).toBe(0);
  });
});

describe('upload: lifecycle', () => {
  it.each(['APPROVED', 'COMPLETED', 'PROPOSED', 'REJECTED'] as const)('cannot attach evidence once the project is %s', async (status) => {
    await setProjectStatus(FX.projectA, status);
    const res = await upload(studentA, visitA);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('FIELD_WORK_NOT_ALLOWED');
    expect(await evidenceCount(visitA)).toBe(0);
  });
});

describe('upload: duplicates and limits', () => {
  it('the same file cannot be attached twice to a visit, but may be re-attached after deletion or to another visit', async () => {
    const bytes = fileBytes.pdf(300);
    const first = await makeEvidence(studentA, visitA, { bytes, type: 'application/pdf', name: 'a.pdf' });
    const dup = await upload(studentA, visitA, { bytes, type: 'application/pdf', name: 'copy.pdf' });
    expect(dup.status).toBe(409);
    expect(await code(dup)).toBe('EVIDENCE_DUPLICATE');
    const visitA2 = await makeVisit(studentA, FX.projectA, { title: 'second visit' });
    expect((await upload(studentA, visitA2, { bytes, type: 'application/pdf' })).status).toBe(200);
    expect((await del(studentA, first)).status).toBe(200);
    expect((await upload(studentA, visitA, { bytes, type: 'application/pdf' })).status).toBe(200);
  });

  it('a duplicate leaves no orphan blob', async () => {
    const bytes = fileBytes.png(500);
    await makeEvidence(studentA, visitA, { bytes });
    const before = await storedFiles();
    expect((await upload(studentA, visitA, { bytes })).status).toBe(409);
    expect(await storedFiles()).toBe(before);
  });

  const seedRows = (visitId: string, n: number, uploader: string) => withDb(async (db) => {
    for (let i = 0; i < n; i++) {
      await db.execute(sql`INSERT INTO evidence (visit_id, uploaded_by_id, type, file_name, mime_type, size_bytes, content_sha256, storage_key)
        VALUES (${visitId}, ${uploader}, 'PHOTO', 'seed.png', 'image/png', 10, ${i.toString(16).padStart(64, "0")}, ${`evidence/00000000-0000-4000-8000-${i.toString().padStart(12, '0')}`})`);
    }
  });
  const profileOfA = async () => withDb(async (db) => ((await db.execute(sql`SELECT id FROM student_profiles WHERE user_id = ${FX.users.studentA.id}`)) as unknown as { id: string }[])[0]!.id);

  it('a visit holds at most EVIDENCE_MAX_PER_VISIT files; deleting one frees a slot', async () => {
    await seedRows(visitA, EVIDENCE_MAX_PER_VISIT, await profileOfA());
    const res = await upload(studentA, visitA);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('EVIDENCE_LIMIT_REACHED');
    await withDb((db) => db.execute(sql`UPDATE evidence SET deleted_at = now() WHERE id = (SELECT id FROM evidence WHERE visit_id = ${visitA} LIMIT 1)`));
    expect((await upload(studentA, visitA)).status).toBe(200);
  });

  it('concurrent uploads cannot overshoot the cap: with one slot left exactly one of several wins', async () => {
    await seedRows(visitA, EVIDENCE_MAX_PER_VISIT - 1, await profileOfA());
    const before = await storedFiles();
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => upload(studentA, visitA)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    for (const r of results.filter((r) => r.status !== 200)) expect(await code(r)).toBe('EVIDENCE_LIMIT_REACHED');
    expect(await evidenceCount(visitA)).toBe(EVIDENCE_MAX_PER_VISIT);
    expect(await storedFiles()).toBe(before + 1); // losers cleaned up their blobs
  });

  it('concurrent identical uploads: exactly one is stored', async () => {
    const bytes = fileBytes.jpeg(400);
    const before = await storedFiles();
    const results = await Promise.all([1, 2, 3, 4].map(() => upload(studentA, visitA, { bytes, type: 'image/jpeg', name: 'p.jpg' })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    for (const r of results.filter((r) => r.status !== 200)) expect(await code(r)).toBe('EVIDENCE_DUPLICATE');
    expect(await evidenceCount(visitA)).toBe(1);
    expect(await storedFiles()).toBe(before + 1);
  });

  it('an upload racing project completion is stored only if it committed first', async () => {
    const [up, done] = await Promise.all([
      upload(studentA, visitA),
      mutate(`/api/projects/${FX.projectA}/status`, faculty1, 'PATCH', { status: 'COMPLETED' }),
    ]);
    expect(done.status).toBe(200);
    expect(await evidenceCount(visitA)).toBe(up.status === 200 ? 1 : 0);
    if (up.status !== 200) expect(await code(up)).toBe('FIELD_WORK_NOT_ALLOWED');
  });
});

describe('download (IDOR)', () => {
  it('own team, assigned faculty and admin may download; others are refused identically to non-existent ids', async () => {
    const id = await makeEvidence(studentA, visitA);
    for (const s of [studentA, faculty1, admin]) expect((await file(s, id)).status).toBe(200);
    const refused = [await file(studentB, id), await file(faculty2, id)];
    for (const r of refused) expect(r.status).toBe(403);
    const ghost = await file(studentB, MISSING);
    expect(ghost.status).toBe(403);
    expect(await ghost.json()).toEqual(await refused[0]!.json());
    expect((await file(admin, MISSING)).status).toBe(404);
    expect((await call(`/api/evidence/${id}/file`)).status).toBe(401);
    expect((await file(studentA, 'not-a-uuid')).status).toBe(400);
  });

  it('evidence of Visit A is invisible through Visit B', async () => {
    const id = await makeEvidence(studentA, visitA);
    expect((await visitDetail(studentB, visitB)).visit.evidence).toEqual([]);
    expect((await call(`/api/field-visits/${visitA}`, { session: studentB })).status).toBe(403);
    expect((await file(studentB, id)).status).toBe(403);
  });

  it('a missing blob is a clean 404, not a 500', async () => {
    const id = await makeEvidence(studentA, visitA);
    await withDb((db) => db.execute(sql`UPDATE evidence SET storage_key = 'evidence/00000000-0000-4000-8000-00000000dead' WHERE id = ${id}`));
    expect((await file(studentA, id)).status).toBe(404);
  });

  it('listings and the visit detail never expose the storage key or content hash', async () => {
    await makeEvidence(studentA, visitA);
    const body = JSON.stringify(await (await call(`/api/projects/${FX.projectA}/field-visits`, { session: faculty1 })).json());
    expect(body).not.toMatch(/storageKey|storage_key|contentSha256|content_sha256/);
  });
});

describe('delete', () => {
  it('the uploader deletes: soft-deleted row (audit), blob removed, gone from every listing and download', async () => {
    const id = await makeEvidence(studentA, visitA);
    const key = (await evidenceRow(id))!.storage_key;
    const before = await storedFiles();
    expect((await del(studentA, id)).status).toBe(200);
    const row = (await evidenceRow(id))!;
    expect(row.deleted_at).not.toBeNull();
    expect(row.deleted_by_user_id).toBe(FX.users.studentA.id);
    expect(row.storage_key).toBe(key);
    expect(await storedFiles()).toBe(before - 1);
    expect((await visitDetail(studentA, visitA)).visit.evidence).toEqual([]);
    expect((await file(studentA, id)).status).toBe(404);
    expect((await file(admin, id)).status).toBe(404);
    expect((await del(studentA, id)).status).toBe(404);
  });

  it('only the uploader may delete among students: a teammate, another team, faculty and anonymous are refused', async () => {
    const mate = await createStudent('evidence-mate');
    await withDb((db) => db.execute(sql`INSERT INTO team_members (team_id, student_id) VALUES (${FX.teamA}, ${mate.profileId})`));
    const mateSession = await login(mate.email);
    const id = await makeEvidence(studentA, visitA);
    expect((await del(mateSession, id)).status).toBe(403);
    expect((await del(studentB, id)).status).toBe(403);
    expect((await del(faculty1, id)).status).toBe(403);
    expect((await del(faculty2, id)).status).toBe(403);
    expect((await call(`/api/evidence/${id}`, { method: 'DELETE' })).status).toBe(401);
    expect((await evidenceRow(id))!.deleted_at).toBeNull();
    expect((await del(studentA, MISSING)).status).toBe(403);
  });

  it('students cannot delete once the project is COMPLETED, but an admin can moderate at any time', async () => {
    const id = await makeEvidence(studentA, visitA);
    await setProjectStatus(FX.projectA, 'COMPLETED');
    const res = await del(studentA, id);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('FIELD_WORK_NOT_ALLOWED');
    expect((await del(admin, id)).status).toBe(200);
    expect((await evidenceRow(id))!.deleted_by_user_id).toBe(FX.users.admin.id);
    expect((await del(admin, MISSING)).status).toBe(404);
  });

  it('concurrent deletes of one file: exactly one succeeds', async () => {
    const id = await makeEvidence(studentA, visitA);
    const results = await Promise.all([1, 2, 3].map(() => del(studentA, id)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 404)).toHaveLength(2);
  });
});

describe('database-level integrity (defence behind the API)', () => {
  const insert = (over: Partial<Record<string, string | number | null>> = {}) => withDb(async (db) => {
    const v = { visit: visitA, sha: 'f'.repeat(64), key: `evidence/${crypto.randomUUID()}`, size: 10, lat: null, lng: null, src: null, ...over };
    const [p] = (await db.execute(sql`SELECT id FROM student_profiles LIMIT 1`)) as unknown as { id: string }[];
    return db.execute(sql`INSERT INTO evidence (visit_id, uploaded_by_id, type, file_name, mime_type, size_bytes, content_sha256, storage_key, latitude, longitude, location_source)
      VALUES (${v.visit}, ${p!.id}, 'PHOTO', 'x.png', 'image/png', ${v.size}, ${v.sha}, ${v.key}, ${v.lat}, ${v.lng}, ${v.src}::location_source)`);
  });

  it('refuses evidence for a visit that does not exist (explicit FK, no polymorphic parent)', async () => {
    await expect(insert({ visit: MISSING })).rejects.toMatchObject({ code: '23503' });
  });
  it('refuses impossible coordinates, half a coordinate pair, and coordinates without a source', async () => {
    await expect(insert({ lat: 95, lng: 0, src: 'MANUAL' })).rejects.toMatchObject({ code: '23514' });
    await expect(insert({ lat: 0, lng: 181, src: 'MANUAL' })).rejects.toMatchObject({ code: '23514' });
    await expect(insert({ lat: 10, lng: null, src: 'MANUAL' })).rejects.toMatchObject({ code: '23514' });
    await expect(insert({ lat: 10, lng: 10, src: null })).rejects.toMatchObject({ code: '23514' });
    await expect(insert({ lat: null, lng: null, src: 'DEVICE' })).rejects.toMatchObject({ code: '23514' });
  });
  it('refuses a non-positive size and a duplicate live (visit, content hash)', async () => {
    await expect(insert({ size: 0 })).rejects.toMatchObject({ code: '23514' });
    await insert({ sha: 'a'.repeat(64) });
    await expect(insert({ sha: 'a'.repeat(64) })).rejects.toMatchObject({ code: '23505' });
  });
  it('visits must reference a real project', async () => {
    await expect(withDb((db) => db.execute(sql`INSERT INTO field_visits (project_id, created_by_id, visited_at, title, purpose)
      VALUES (${MISSING}, (SELECT id FROM student_profiles LIMIT 1), now(), 't', 'p')`))).rejects.toMatchObject({ code: '23503' });
  });
});
