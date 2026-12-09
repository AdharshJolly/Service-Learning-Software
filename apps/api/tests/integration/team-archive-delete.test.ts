import { describe, it, expect, beforeAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX, withDb, startProject, setProjectStatus } from '../support/fixtures';
import { login, mutate, call, type Session } from '../support/http';
import { adminCreateTeam, createStudent, rows } from '../support/domain';

let admin: Session;
let fac1: Session;
let student: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  admin = await login(FX.users.admin.email);
  fac1 = await login(FX.users.faculty1.email);
  student = await login(FX.users.studentA.email);
});

const body = async (res: Response) => (await res.json()) as Record<string, any>;
const audit = (action: string, teamId: string) =>
  rows<{ metadata: Record<string, unknown>; actor_user_id: string }>(
    sql`SELECT metadata, actor_user_id FROM audit_events WHERE action = ${action} AND team_id = ${teamId}`);
const archive = (id: string) => mutate(`/api/teams/${id}/archive`, admin, 'POST');
const restore = (id: string) => mutate(`/api/teams/${id}/restore`, admin, 'POST');

describe('team archive and restore', () => {
  it('only admins may archive, restore or delete, and CSRF is required', async () => {
    const t = await adminCreateTeam(admin, 'rbac-team', FX.cycle);
    expect((await mutate(`/api/teams/${t}/archive`, fac1, 'POST')).status).toBe(403);
    expect((await mutate(`/api/teams/${t}/archive`, student, 'POST')).status).toBe(403);
    expect((await mutate(`/api/teams/${t}`, fac1, 'DELETE')).status).toBe(403);
    expect((await call(`/api/teams/${t}/archive`, { method: 'POST', session: admin })).status).toBe(403);
    expect((await call(`/api/teams/${t}`, { method: 'DELETE', session: admin })).status).toBe(403);
  });

  it('archives and restores with audit rows, and rejects repeats', async () => {
    const t = await adminCreateTeam(admin, 'cycle-team', FX.cycle);
    const res = await archive(t);
    expect(res.status).toBe(200);
    expect((await body(res)).archivedAt).toBeTruthy();
    expect((await audit('TEAM_ARCHIVED', t))).toHaveLength(1);
    expect((await archive(t)).status).toBe(409);
    expect((await body(await archive(t))).code).toBe('ALREADY_ARCHIVED');

    expect((await restore(t)).status).toBe(200);
    expect((await audit('TEAM_RESTORED', t))).toHaveLength(1);
    expect((await body(await restore(t))).code).toBe('NOT_ARCHIVED');
  });

  it('returns 404 for an unknown team', async () => {
    const missing = '00000000-0000-4000-8000-0000000000ff';
    expect((await archive(missing)).status).toBe(404);
    expect((await mutate(`/api/teams/${missing}`, admin, 'DELETE')).status).toBe(404);
  });

  it('refuses to archive a team whose project is in progress', async () => {
    await startProject(FX.projectA, 5);
    try {
      const res = await archive(FX.teamA);
      expect(res.status).toBe(409);
      expect((await body(res)).code).toBe('PROJECT_IN_PROGRESS');
    } finally {
      await setProjectStatus(FX.projectA, 'APPROVED');
    }
  });
});

describe('archived teams are closed and hidden', () => {
  it('rejects add, move, update and change requests with TEAM_ARCHIVED', async () => {
    const s = await createStudent('arch-add');
    const t = await adminCreateTeam(admin, 'closed-team', FX.cycle);
    await archive(t);

    const add = await mutate(`/api/teams/${t}/members`, admin, 'POST', { studentId: s.profileId });
    expect(add.status).toBe(409);
    expect((await body(add)).code).toBe('TEAM_ARCHIVED');

    const update = await mutate(`/api/teams/${t}`, admin, 'PATCH', { name: 'renamed', cycleId: FX.cycle });
    expect(update.status).toBe(409);
    expect((await body(update)).code).toBe('TEAM_ARCHIVED');

    const mover = await createStudent('arch-move');
    await withDb((db) => db.execute(sql`INSERT INTO team_members (team_id, student_id) VALUES (${FX.teamA}, ${mover.profileId})`));
    const move = await mutate(`/api/teams/${FX.teamA}/members/${mover.profileId}/move`, admin, 'POST', { toTeamId: t });
    expect(move.status).toBe(409);
    expect((await body(move)).code).toBe('TEAM_ARCHIVED');

    const req = await mutate('/api/faculty/team-change-requests', fac1, 'POST', { studentId: mover.profileId, toTeamId: t, reason: 'Moving to the archived team' });
    expect(req.status).toBe(409);
    expect((await body(req)).code).toBe('TEAM_ARCHIVED');
  });

  it('refuses to move a member out of, or request a change from, an archived team', async () => {
    const mover = await createStudent('arch-source');
    const dest = await adminCreateTeam(admin, 'open-dest', FX.cycle);
    await withDb((db) => db.execute(sql`INSERT INTO team_members (team_id, student_id) VALUES (${FX.teamA}, ${mover.profileId})`));
    await archive(FX.teamA);
    try {
      const move = await mutate(`/api/teams/${FX.teamA}/members/${mover.profileId}/move`, admin, 'POST', { toTeamId: dest });
      expect(move.status).toBe(409);
      expect((await body(move)).code).toBe('TEAM_ARCHIVED');
      const still = await rows<{ team_id: string }>(sql`SELECT team_id FROM team_members WHERE student_id = ${mover.profileId}`);
      expect(still.map((r) => r.team_id)).toEqual([FX.teamA]);

      const req = await mutate('/api/faculty/team-change-requests', fac1, 'POST', { studentId: mover.profileId, toTeamId: dest, reason: 'Leaving the archived team' });
      expect(req.status).toBe(409);
      expect((await body(req)).code).toBe('TEAM_ARCHIVED');
    } finally {
      await restore(FX.teamA);
    }

    // Once restored, the same move works between two active teams.
    const ok = await mutate(`/api/teams/${FX.teamA}/members/${mover.profileId}/move`, admin, 'POST', { toTeamId: dest });
    expect(ok.status).toBe(200);
  });

  it('hides archived teams from the team list and change targets, and brings them back on restore', async () => {
    const t = await adminCreateTeam(admin, 'hidden-team', FX.cycle);
    const ids = async () => ((await body(await call('/api/teams', { session: admin }))).teams as { id: string }[]).map((x) => x.id);
    const targets = async () => ((await body(await call(`/api/faculty/teams/${FX.teamA}/change-targets`, { session: fac1 }))).teams as { id: string }[]).map((x) => x.id);
    expect(await ids()).toContain(t);
    expect(await targets()).toContain(t);

    await archive(t);
    expect(await ids()).not.toContain(t);
    expect(await targets()).not.toContain(t);

    await restore(t);
    expect(await ids()).toContain(t);
    expect(await targets()).toContain(t);
  });

  it('GET /api/teams/:id still opens an archived team and reports archivedAt', async () => {
    const t = await adminCreateTeam(admin, 'detail-team', FX.cycle);
    await archive(t);
    const res = await call(`/api/teams/${t}`, { session: admin });
    expect(res.status).toBe(200);
    expect((await body(res)).team.archivedAt).toBeTruthy();
  });

  it('drops archived teams from the faculty overview and brings them back on restore', async () => {
    const overview = async () => {
      const res = await call('/api/faculty/overview', { session: fac1 });
      expect(res.status).toBe(200);
      return JSON.stringify(await res.json());
    };
    expect(await overview()).toContain(FX.teamA);
    await archive(FX.teamA);
    try {
      expect(await overview()).not.toContain(FX.teamA);
    } finally {
      await restore(FX.teamA);
    }
    expect(await overview()).toContain(FX.teamA);
  });

  it('overview filter: exclude (default), include and only', async () => {
    const live = await adminCreateTeam(admin, 'ov-live', FX.cycle);
    const gone = await adminCreateTeam(admin, 'ov-gone', FX.cycle);
    await archive(gone);
    const list = async (qs: string) =>
      ((await body(await call(`/api/admin/teams?pageSize=100&${qs}`, { session: admin }))).teams as { id: string }[]).map((x) => x.id);

    const def = await list('');
    expect(def).toContain(live);
    expect(def).not.toContain(gone);

    const inc = await list('archived=include');
    expect(inc).toContain(live);
    expect(inc).toContain(gone);

    const only = await list('archived=only');
    expect(only).toContain(gone);
    expect(only).not.toContain(live);
  });
});

describe('team delete', () => {
  it('deletes an empty team and writes an audit snapshot', async () => {
    const t = await adminCreateTeam(admin, 'empty-team', FX.cycle);
    const res = await mutate(`/api/teams/${t}`, admin, 'DELETE');
    expect(res.status).toBe(200);
    expect((await rows(sql`SELECT 1 FROM teams WHERE id = ${t}`))).toHaveLength(0);
    const [snap] = await audit('TEAM_DELETED', t);
    expect(snap?.metadata).toMatchObject({ name: 'empty-team', cycleId: FX.cycle, memberCount: 0, wasArchived: false });
  });

  it('deletes an archived team with members and removes its member links', async () => {
    const s = await createStudent('del-member');
    const t = await adminCreateTeam(admin, 'member-team', FX.cycle, [s.rollNumber]);
    expect((await rows(sql`SELECT 1 FROM team_members WHERE team_id = ${t}`))).toHaveLength(1);
    await archive(t);
    const res = await mutate(`/api/teams/${t}`, admin, 'DELETE');
    expect(res.status).toBe(200);
    expect((await rows(sql`SELECT 1 FROM team_members WHERE team_id = ${t}`))).toHaveLength(0);
    const [snap] = await audit('TEAM_DELETED', t);
    expect(snap?.metadata).toMatchObject({ memberCount: 1, wasArchived: true });
    // The student account survives; only the membership went.
    expect((await rows(sql`SELECT 1 FROM student_profiles WHERE id = ${s.profileId}`))).toHaveLength(1);
  });

  it('refuses a team with recorded work (409 HAS_HISTORY) and leaves everything intact', async () => {
    const members = (await rows(sql`SELECT 1 FROM team_members WHERE team_id = ${FX.teamA}`)).length;
    expect(members).toBeGreaterThan(0);
    const res = await mutate(`/api/teams/${FX.teamA}`, admin, 'DELETE');
    expect(res.status).toBe(409);
    expect((await body(res)).code).toBe('HAS_HISTORY');
    expect((await rows(sql`SELECT 1 FROM teams WHERE id = ${FX.teamA}`))).toHaveLength(1);
    expect((await rows(sql`SELECT 1 FROM team_members WHERE team_id = ${FX.teamA}`))).toHaveLength(members);
    expect((await rows(sql`SELECT 1 FROM faculty_assignments WHERE team_id = ${FX.teamA}`))).toHaveLength(1);
    expect(await audit('TEAM_DELETED', FX.teamA)).toHaveLength(0);
  });
});
