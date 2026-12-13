import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX, setProjectStatus, withDb } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';
import { createStudent, rows } from '../support/domain';
import { arrangeFieldWork, code, makeVisit, visitBody } from '../support/field-work';

let admin: Session, faculty1: Session, faculty2: Session, studentA: Session, studentB: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [admin, faculty1, faculty2, studentA, studentB] = await Promise.all([
    login(FX.users.admin.email), login(FX.users.faculty1.email), login(FX.users.faculty2.email),
    login(FX.users.studentA.email), login(FX.users.studentB.email),
  ]);
});

beforeEach(() => arrangeFieldWork());

const create = (s: Session | null, projectId: string, body: unknown = visitBody()) =>
  s ? mutate(`/api/projects/${projectId}/field-visits`, s, 'POST', body) : call(`/api/projects/${projectId}/field-visits`, { method: 'POST', body });
const list = (s: Session, projectId: string) => call(`/api/projects/${projectId}/field-visits`, { session: s });
const detail = (s: Session, id: string) => call(`/api/field-visits/${id}`, { session: s });
const patch = (s: Session, id: string, body: unknown) => mutate(`/api/field-visits/${id}`, s, 'PATCH', body);
const visitRows = (projectId: string) => rows<{ id: string; title: string; created_by_id: string; updated_ms: number }>(sql`SELECT *, (extract(epoch from updated_at) * 1000)::float8 AS updated_ms FROM field_visits WHERE project_id = ${projectId}`);
const MISSING = '00000000-0000-4000-8000-0000000fffff';

describe('create: validation', () => {
  it('replays an offline visit with the same client ID exactly once', async () => {
    const clientId = crypto.randomUUID();
    const body = visitBody({ clientId });
    const [first, retry] = await Promise.all([create(studentA, FX.projectA, body), create(studentA, FX.projectA, body)]);
    expect(first.status).toBe(200);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(await first.json());
    expect((await visitRows(FX.projectA)).map(({ id }) => id)).toEqual([clientId]);
    expect((await create(studentB, FX.projectB, body)).status).toBe(409);
  });
  it('records a visit owned by the project, attributed to the session student (never to a body field)', async () => {
    const res = await create(studentA, FX.projectA, visitBody({ outcome: '  Agreed on a schedule ' }));
    expect(res.status).toBe(200);
    const { visit } = (await res.json()) as { visit: { projectId: string; outcome: string; createdById: string } };
    expect(visit.projectId).toBe(FX.projectA);
    expect(visit.outcome).toBe('Agreed on a schedule');
    const [profile] = await rows<{ id: string }>(sql`SELECT id FROM student_profiles WHERE user_id = ${FX.users.studentA.id}`);
    expect(visit.createdById).toBe(profile!.id);
  });

  it.each([
    ['missing title', { title: undefined }],
    ['blank title', { title: '   ' }],
    ['missing purpose', { purpose: undefined }],
    ['missing visitedAt', { visitedAt: undefined }],
    ['unparseable date', { visitedAt: 'next tuesday' }],
    ['future date', { visitedAt: new Date(Date.now() + 7 * 86_400_000).toISOString() }],
    ['title too long', { title: 'x'.repeat(256) }],
    ['purpose too long', { purpose: 'x'.repeat(2001) }],
    ['outcome too long', { outcome: 'x'.repeat(5001) }],
    ['smuggled projectId', { projectId: FX.projectB }],
    ['smuggled teamId', { teamId: FX.teamB }],
    ['smuggled communityId', { communityId: FX.projectB }],
    ['smuggled createdById', { createdById: FX.users.studentB.id }],
    ['smuggled status', { status: 'COMPLETED' }],
    ['wrong type', { title: 123 }],
  ])('rejects %s', async (_label, over) => {
    const res = await create(studentA, FX.projectA, { ...visitBody(), ...over });
    expect(res.status).toBe(400);
    expect(await code(res)).toBe('VALIDATION_FAILED');
    expect(await visitRows(FX.projectA)).toHaveLength(0);
  });

  it('rejects a non-JSON-object body and a malformed project id', async () => {
    expect((await create(studentA, FX.projectA, [])).status).toBe(400);
    expect((await create(studentA, 'nope')).status).toBe(400);
  });
});

describe('create: lifecycle and prerequisites', () => {
  it.each(['PROPOSED', 'APPROVED', 'REJECTED', 'COMPLETED'] as const)('a %s project cannot receive visits (409 FIELD_WORK_NOT_ALLOWED)', async (status) => {
    await setProjectStatus(FX.projectA, status);
    const res = await create(studentA, FX.projectA);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('FIELD_WORK_NOT_ALLOWED');
    expect(await visitRows(FX.projectA)).toHaveLength(0);
  });

  it('requires the project to have a community (409 COMMUNITY_REQUIRED)', async () => {
    await withDb((db) => db.execute(sql`DELETE FROM communities WHERE project_id = ${FX.projectA}`));
    const res = await create(studentA, FX.projectA);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('COMMUNITY_REQUIRED');
  });
});

describe('authorization and relationship integrity', () => {
  it('Student A + Project B: refused and nothing is written; Student B + Project A likewise', async () => {
    expect((await create(studentA, FX.projectB)).status).toBe(403);
    expect((await create(studentB, FX.projectA)).status).toBe(403);
    expect(await visitRows(FX.projectA)).toHaveLength(0);
    expect(await visitRows(FX.projectB)).toHaveLength(0);
  });

  it('faculty (even assigned), admin and anonymous callers cannot create visits', async () => {
    expect((await create(faculty1, FX.projectA)).status).toBe(403);
    expect((await create(admin, FX.projectA)).status).toBe(403);
    expect((await create(null, FX.projectA)).status).toBe(401);
  });

  it('a missing project is indistinguishable from an unrelated one', async () => {
    const missing = await create(studentA, MISSING);
    const unrelated = await create(studentA, FX.projectB);
    expect(missing.status).toBe(403);
    expect(await missing.json()).toEqual(await unrelated.json());
  });

  it('a deactivated student is locked out immediately', async () => {
    const spare = await createStudent('visit-inactive');
    await withDb(async (db) => {
      await db.execute(sql`INSERT INTO team_members (team_id, student_id) VALUES (${FX.teamA}, ${spare.profileId})`);
    });
    const s = await login(spare.email);
    expect((await create(s, FX.projectA)).status).toBe(200);
    await withDb((db) => db.execute(sql`UPDATE users SET status = 'INACTIVE' WHERE id = ${spare.userId}`));
    expect((await create(s, FX.projectA)).status).toBe(401);
    expect((await list(s, FX.projectA)).status).toBe(401);
  });

  it('teammates share the record: another member of the team may read and edit a colleague\'s visit', async () => {
    const mate = await createStudent('visit-mate');
    await withDb((db) => db.execute(sql`INSERT INTO team_members (team_id, student_id) VALUES (${FX.teamA}, ${mate.profileId})`));
    const mateSession = await login(mate.email);
    const id = await makeVisit(studentA, FX.projectA);
    expect((await detail(mateSession, id)).status).toBe(200);
    expect((await patch(mateSession, id, { title: 'Edited by teammate' })).status).toBe(200);
  });
});

describe('read access (IDOR)', () => {
  it('list: own team, assigned faculty and admin see visits; other teams/faculty are refused', async () => {
    await makeVisit(studentA, FX.projectA);
    for (const s of [studentA, faculty1, admin]) {
      const res = await list(s, FX.projectA);
      expect(res.status).toBe(200);
      expect(((await res.json()) as { visits: unknown[] }).visits).toHaveLength(1);
    }
    for (const s of [studentB, faculty2]) expect((await list(s, FX.projectA)).status).toBe(403);
    expect((await call(`/api/projects/${FX.projectA}/field-visits`)).status).toBe(401);
  });

  it('list: a missing project is uniform 403 for non-admins and 404 for admins', async () => {
    expect((await list(studentA, MISSING)).status).toBe(403);
    expect((await list(faculty1, MISSING)).status).toBe(403);
    expect((await list(admin, MISSING)).status).toBe(404);
  });

  it('detail: guessed ids do not reveal another team\'s visit and look identical to non-existent ones', async () => {
    const visitA = await makeVisit(studentA, FX.projectA);
    const visitB = await makeVisit(studentB, FX.projectB);

    const own = await detail(studentA, visitA);
    expect(own.status).toBe(200);
    const body = (await own.json()) as { visit: { id: string; evidence: unknown[] }; project: { id: string; status: string }; community: { name: string }; canRecord: boolean };
    expect(body.visit.id).toBe(visitA);
    expect(body.project.id).toBe(FX.projectA);
    expect(body.community.name).toBe('Community A');
    expect(body.canRecord).toBe(true);

    expect((await detail(faculty1, visitA)).status).toBe(200);
    expect((await detail(admin, visitA)).status).toBe(200);

    const probes = [await detail(studentA, visitB), await detail(studentB, visitA), await detail(faculty2, visitA), await detail(faculty1, visitB)];
    for (const r of probes) expect(r.status).toBe(403);
    const ghost = await detail(studentA, MISSING);
    expect(ghost.status).toBe(403);
    expect(await ghost.json()).toEqual(await probes[0]!.json());
    expect((await detail(admin, MISSING)).status).toBe(404);
    expect((await call(`/api/field-visits/${visitA}`)).status).toBe(401);
    expect((await detail(studentA, 'not-a-uuid')).status).toBe(400);
  });
});

describe('edit', () => {
  it('a team member edits fields; updatedAt advances; outcome can be cleared', async () => {
    const id = await makeVisit(studentA, FX.projectA, { outcome: 'first' });
    const before = (await visitRows(FX.projectA))[0]!;
    const res = await patch(studentA, id, { title: 'Renamed', outcome: '' });
    expect(res.status).toBe(200);
    const after = (await visitRows(FX.projectA))[0]!;
    expect(after.title).toBe('Renamed');
    expect(after.updated_ms).toBeGreaterThan(before.updated_ms);
    const [{ outcome }] = await rows<{ outcome: string | null }>(sql`SELECT outcome FROM field_visits WHERE id = ${id}`) as [{ outcome: string | null }];
    expect(outcome).toBeNull();
  });

  it('rejects empty/invalid/relationship-changing bodies; Visit A cannot be moved to Project B', async () => {
    const id = await makeVisit(studentA, FX.projectA);
    for (const body of [{}, { title: '' }, { visitedAt: 'x' }, { projectId: FX.projectB }, { createdById: FX.users.studentB.id }, { id: MISSING }]) {
      const res = await patch(studentA, id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await visitRows(FX.projectA))).toHaveLength(1);
    expect((await visitRows(FX.projectB))).toHaveLength(0);
  });

  it('other teams, faculty and admin cannot edit; the visit is unchanged', async () => {
    const id = await makeVisit(studentA, FX.projectA);
    expect((await patch(studentB, id, { title: 'pwned' })).status).toBe(403);
    expect((await patch(faculty1, id, { title: 'pwned' })).status).toBe(403);
    expect((await patch(admin, id, { title: 'pwned' })).status).toBe(403);
    expect((await patch(studentA, MISSING, { title: 'x' })).status).toBe(403);
    expect((await visitRows(FX.projectA))[0]!.title).toBe('Baseline survey');
  });

  it.each(['APPROVED', 'COMPLETED'] as const)('cannot edit once the project is %s', async (status) => {
    const id = await makeVisit(studentA, FX.projectA);
    await setProjectStatus(FX.projectA, status);
    const res = await patch(studentA, id, { title: 'late' });
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('FIELD_WORK_NOT_ALLOWED');
  });

  it('reading stays possible after completion', async () => {
    const id = await makeVisit(studentA, FX.projectA);
    await setProjectStatus(FX.projectA, 'COMPLETED');
    expect((await detail(studentA, id)).status).toBe(200);
    expect((await detail(faculty1, id)).status).toBe(200);
  });
});

describe('concurrency', () => {
  it('a visit edit racing the project completing is either applied before it or refused; never applied after', async () => {
    for (let i = 0; i < 4; i++) {
      await arrangeFieldWork();
      const id = await makeVisit(studentA, FX.projectA);
      const [editRes, completeRes] = await Promise.all([
        patch(studentA, id, { title: `race ${i}` }),
        mutate(`/api/projects/${FX.projectA}/status`, faculty1, 'PATCH', { status: 'COMPLETED' }),
      ]);
      expect(completeRes.status).toBe(200);
      expect([200, 409]).toContain(editRes.status);
      if (editRes.status === 409) expect(await code(editRes)).toBe('FIELD_WORK_NOT_ALLOWED');
      const [v] = await visitRows(FX.projectA);
      const [{ done }] = await rows<{ done: number }>(sql`SELECT (extract(epoch from max(created_at)) * 1000)::float8 AS done FROM project_status_history WHERE project_id = ${FX.projectA} AND to_status = 'COMPLETED'`) as [{ done: number }];
      // The edit committed (if at all) no later than the completion.
      if (v!.title === `race ${i}`) expect(v!.updated_ms).toBeLessThanOrEqual(done + 1000);
      expect(editRes.status === 200).toBe(v!.title === `race ${i}`);
    }
  });

  it('a visit being created while the project completes yields no visit on a COMPLETED project unless it committed first', async () => {
    await arrangeFieldWork();
    const [createRes, completeRes] = await Promise.all([
      create(studentA, FX.projectA),
      mutate(`/api/projects/${FX.projectA}/status`, faculty1, 'PATCH', { status: 'COMPLETED' }),
    ]);
    expect(completeRes.status).toBe(200);
    const n = (await visitRows(FX.projectA)).length;
    expect(n).toBe(createRes.status === 200 ? 1 : 0);
    if (createRes.status !== 200) expect(await code(createRes)).toBe('FIELD_WORK_NOT_ALLOWED');
  });
});
