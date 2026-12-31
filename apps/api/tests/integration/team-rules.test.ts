import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX } from '../support/fixtures';
import { login, call, mutate, type Session } from '../support/http';
import { adminCreateCycle, createStudent, rows } from '../support/domain';

/** The same team rules through every entry path, and an audit row (actor, scope, previous, new) for each change. */
let admin: Session;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (res: Response) => (await res.json()) as any;

type Audit = { actor_user_id: string; target_user_id: string | null; team_id: string | null; metadata: Record<string, unknown> };
const audits = (action: string) =>
  rows<Audit>(sql`SELECT actor_user_id, target_user_id, team_id, metadata FROM audit_events WHERE action = ${action} ORDER BY created_at`);

const facultyId = async (userId: string) => (await rows<{ id: string }>(sql`SELECT id FROM faculty_profiles WHERE user_id = ${userId}`))[0]!.id;
const studentId = async (userId: string) => (await rows<{ id: string }>(sql`SELECT id FROM student_profiles WHERE user_id = ${userId}`))[0]!.id;
const completeCycle = (id: string) => rows(sql`UPDATE service_learning_cycles SET status = 'COMPLETED' WHERE id = ${id}`);
const deactivate = (userId: string) => mutate(`/api/users/${userId}/status`, admin, 'PATCH', { status: 'INACTIVE' });
const teamCount = async (name: string) => (await rows(sql`SELECT 1 FROM teams WHERE name = ${name}`)).length;
const bulk = (faculty: unknown, teamName: string, rollNumber: string, cycleId?: string) =>
  mutate('/api/admin/teams/bulk?dryRun=false', admin, 'POST', {
    cycleId, faculty, group: { className: '3BCA A', name: 'G1' }, teams: [{ name: teamName, students: [{ registerNumber: rollNumber }] }],
  });

beforeEach(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  admin = await login(FX.users.admin.email);
});
afterAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
});

describe('inactive supervisors', () => {
  it('are rejected when creating or editing a team, and marked in the faculty list', async () => {
    const f2 = await facultyId(FX.users.faculty2.id);
    expect((await deactivate(FX.users.faculty2.id)).status).toBe(200);

    const created = await mutate('/api/teams', admin, 'POST', { name: 'Inactive sup', facultyId: f2 });
    expect([created.status, (await body(created)).code]).toEqual([409, 'FACULTY_INACTIVE']);
    expect(await teamCount('Inactive sup')).toBe(0);

    const edited = await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { name: 'A', facultyId: f2 });
    expect([edited.status, (await body(edited)).code]).toEqual([409, 'FACULTY_INACTIVE']);

    const list = (await body(await call('/api/faculty', { session: admin }))).faculty as { id: string; status: string }[];
    expect(list.find((f) => f.id === f2)!.status).toBe('INACTIVE');
  });

  it('do not block other edits to a team they already supervise', async () => {
    const f1 = await facultyId(FX.users.faculty1.id);
    await deactivate(FX.users.faculty1.id);
    const res = await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { name: 'Renamed', facultyId: f1 });
    expect(res.status).toBe(200);
  });

  it('are rejected by the import', async () => {
    const f2 = await facultyId(FX.users.faculty2.id);
    const spare = await createStudent('rules-spare');
    await deactivate(FX.users.faculty2.id);
    for (const faculty of [{ facultyId: f2 }, { email: FX.users.faculty2.email, name: 'Faculty Two' }]) {
      const res = await bulk(faculty, 'Imported', spare.rollNumber);
      const out = await body(res);
      expect([res.status === 200 ? out.teams[0].errors[0].code : out.code]).toEqual(['FACULTY_INACTIVE']);
    }
    expect(await teamCount('Imported')).toBe(0);
  });
});

describe('closed cycles', () => {
  it('reject team creation and team moves through the API and the import', async () => {
    const closed = await adminCreateCycle(admin, 'Closed year');
    await completeCycle(closed);
    const spare = await createStudent('rules-spare');

    const created = await mutate('/api/teams', admin, 'POST', { name: 'Late team', cycleId: closed });
    expect([created.status, (await body(created)).code]).toEqual([409, 'CYCLE_COMPLETED']);

    const empty = await body(await mutate('/api/teams', admin, 'POST', { name: 'Movable' }));
    const moved = await mutate(`/api/teams/${empty.team.id}`, admin, 'PATCH', { name: 'Movable', cycleId: closed });
    expect([moved.status, (await body(moved)).code]).toEqual([409, 'CYCLE_COMPLETED']);

    const imported = await bulk({ facultyId: await facultyId(FX.users.faculty1.id) }, 'Late import', spare.rollNumber, closed);
    expect([imported.status, (await body(imported)).code]).toEqual([409, 'CYCLE_COMPLETED']);
    expect(await teamCount('Late team') + await teamCount('Late import')).toBe(0);
  });
});

describe('leader', () => {
  it('is cleared when a roster replacement removes them, and the history is kept', async () => {
    const a = await studentId(FX.users.studentA.id);
    await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { name: 'A', leaderId: a });
    const spare = await createStudent('rules-spare');

    const res = await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { name: 'A', studentRollNumbers: [spare.rollNumber] });
    expect(res.status).toBe(200);
    expect((await body(res)).team.leaderId).toBeNull();

    expect((await audits('TEAM_LEADER_CHANGED')).at(-1)!.metadata).toEqual({ fromLeaderId: a, toLeaderId: null });
    expect((await audits('TEAM_ROSTER_REPLACED'))[0]).toMatchObject({
      actor_user_id: FX.users.admin.id, team_id: FX.teamA, metadata: { fromStudentIds: [a], toStudentIds: [spare.profileId] },
    });
  });
});

describe('audit', () => {
  it('records account status changes', async () => {
    await deactivate(FX.users.spare.id);
    expect(await audits('USER_STATUS_CHANGED')).toEqual([
      { actor_user_id: FX.users.admin.id, target_user_id: FX.users.spare.id, team_id: null, metadata: { fromStatus: 'ACTIVE', toStatus: 'INACTIVE' } },
    ]);
  });

  it('records cycle and team creation', async () => {
    const cycleId = await adminCreateCycle(admin, 'Audited year');
    const f1 = await facultyId(FX.users.faculty1.id);
    const { team } = await body(await mutate('/api/teams', admin, 'POST', { name: 'Audited', cycleId, facultyId: f1 }));

    expect((await audits('CYCLE_CREATED'))[0]).toMatchObject({
      actor_user_id: FX.users.admin.id, metadata: { cycleId, name: 'Audited year', status: 'DRAFT' },
    });
    expect((await audits('TEAM_CREATED'))[0]).toMatchObject({
      actor_user_id: FX.users.admin.id, team_id: team.id, metadata: { cycleId, name: 'Audited' },
    });
    expect((await audits('TEAM_FACULTY_CHANGED'))[0]).toMatchObject({
      team_id: team.id, target_user_id: FX.users.faculty1.id, metadata: { fromFacultyId: null, toFacultyId: f1 },
    });
  });

  it('records a faculty change with the previous and new value, and nothing when unchanged', async () => {
    const f1 = await facultyId(FX.users.faculty1.id);
    const f2 = await facultyId(FX.users.faculty2.id);
    await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { name: 'A', facultyId: f1 });
    expect(await audits('TEAM_FACULTY_CHANGED')).toHaveLength(0);
    await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { name: 'A', facultyId: f2 });
    expect(await audits('TEAM_FACULTY_CHANGED')).toEqual([
      { actor_user_id: FX.users.admin.id, target_user_id: FX.users.faculty2.id, team_id: FX.teamA, metadata: { fromFacultyId: f1, toFacultyId: f2 } },
    ]);
  });

  it('keeps co-supervisors on an unrelated edit, and records every supervisor a change removes', async () => {
    const f1 = await facultyId(FX.users.faculty1.id);
    const f2 = await facultyId(FX.users.faculty2.id);
    await rows(sql`INSERT INTO faculty_assignments (team_id, faculty_id) VALUES (${FX.teamA}, ${f2}) ON CONFLICT DO NOTHING`);
    const assigned = async () => (await rows(sql`SELECT 1 FROM faculty_assignments WHERE team_id = ${FX.teamA}`)).length;
    for (const kept of [f1, f2]) await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { name: 'A', facultyId: kept });
    expect(await assigned()).toBe(2);

    await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { name: 'A', facultyId: null });
    expect(await assigned()).toBe(0);
    const removed = (await audits('TEAM_FACULTY_CHANGED'))[0]!.metadata.removedFacultyIds as string[];
    expect([...removed].sort()).toEqual([f1, f2].sort());
  });

  it('records teams created by the import', async () => {
    const spare = await createStudent('rules-spare');
    const f1 = await facultyId(FX.users.faculty1.id);
    expect((await bulk({ facultyId: f1 }, 'Imported', spare.rollNumber)).status).toBe(200);
    expect((await audits('TEAM_CREATED'))[0]).toMatchObject({
      actor_user_id: FX.users.admin.id, metadata: { cycleId: FX.cycle, name: 'Imported', bulk: true },
    });
    expect((await audits('TEAM_FACULTY_CHANGED'))[0]!.metadata).toEqual({ fromFacultyId: null, toFacultyId: f1, bulk: true });
  });
});
