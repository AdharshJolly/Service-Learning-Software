import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { sql } from '@service-learning/db';
import { db } from '../../src/db';
import { writeTeamSizeSettings } from '../../src/modules/accounts/settings';
import { resetAndSeed, FX } from '../support/fixtures';
import { login, mutate, type Session } from '../support/http';
import { rows } from '../support/domain';

let admin: Session;
let faculty: Session;
const setMax = (max: number) => db.transaction((tx) => writeTeamSizeSettings(tx, { minTeamSize: 2, maxTeamSize: max }, FX.users.admin.id));
const count = async (q: ReturnType<typeof sql>) => Number((await rows<{ c: string }>(q))[0]!.c);
const facultyProfileId = async (email: string) => (await rows<{ id: string }>(sql`SELECT fp.id FROM faculty_profiles fp JOIN users u ON u.id = fp.user_id WHERE u.email = ${email}`))[0]!.id;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  admin = await login(FX.users.admin.email);
  faculty = await login(FX.users.faculty1.email);
});
beforeEach(async () => {
  await setMax(6);
});
afterAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
});

let n = 0;
const stu = (extra: Record<string, unknown> = {}) => {
  n += 1;
  return { registerNumber: `B-${n}-${Date.now()}`, name: `Bulk ${n}`, email: `bulk${n}-${Date.now()}@example.test`, ...extra };
};
type Res = {
  dryRun: boolean;
  summary: Record<string, number>;
  teams: { name: string; status: string; teamCreated: boolean; errors: { code: string }[]; faculty?: { status: string }; fill?: { size: number; incomplete: boolean }; rows: { status: string; code?: string; invite?: { sent: boolean; link: string } }[] }[];
};
const NEW_FACULTY = { email: 'batch-fac@example.test', name: 'Batch Fac' };
const NEW_GROUP = { className: '3BCA A', name: 'G1' };
type Batch = { faculty?: unknown; group?: unknown };
const post = (teams: unknown[], dryRun: boolean, batch: Batch = {}, session = admin) =>
  mutate(`/api/admin/teams/bulk?dryRun=${dryRun}`, session, 'POST', { cycleId: FX.cycle, faculty: batch.faculty ?? NEW_FACULTY, group: batch.group ?? NEW_GROUP, teams });
const run = async (teams: unknown[], dryRun: boolean, batch: Batch = {}, session = admin) => {
  const res = await post(teams, dryRun, batch, session);
  return { status: res.status, body: (await res.json()) as Res };
};

describe('POST /api/admin/teams/bulk', () => {
  it('dry run reports the outcome and saves nothing, not even the new group or faculty', async () => {
    const users = await count(sql`SELECT count(*) c FROM users`);
    const teams = await count(sql`SELECT count(*) c FROM teams`);
    const { status, body } = await run([{ name: 'Dry Team', students: [stu(), stu(), stu()] }], true, { group: { className: '3BCA A', name: 'G9' } });
    expect(status).toBe(200);
    expect(body.dryRun).toBe(true);
    expect(body.teams[0]!.status).toBe('OK');
    expect(body.teams[0]!.teamCreated).toBe(true);
    expect(body.teams[0]!.rows.map((r) => r.status)).toEqual(['CREATED_USER', 'CREATED_USER', 'CREATED_USER']);
    expect(body.teams[0]!.fill?.size).toBe(3);
    expect(await count(sql`SELECT count(*) c FROM users`)).toBe(users);
    expect(await count(sql`SELECT count(*) c FROM teams`)).toBe(teams);
    expect(await count(sql`SELECT count(*) c FROM class_groups WHERE name = 'G9'`)).toBe(0);
    expect(await count(sql`SELECT count(*) c FROM faculty_class_assignments`)).toBe(0);
  });

  it('dry run counts a new faculty once across teams', async () => {
    const { body } = await run([{ name: 'Dry A', students: [stu()] }, { name: 'Dry B', students: [stu()] }], true);
    expect(body.summary.usersCreated).toBe(3);
  });

  it('commit applies one new faculty and one new group to every team', async () => {
    const a = [stu(), stu()];
    const b = [stu(), stu()];
    const { status, body } = await run([{ name: 'Real Team A', students: a }, { name: 'Real Team B', students: b }], false, { group: { className: '3BCA B', name: 'Alpha' } });
    expect(status).toBe(200);
    expect(body.teams.map((t) => t.status)).toEqual(['OK', 'OK']);
    expect(body.teams[0]!.faculty?.status).toBe('CREATED_USER');
    expect(body.teams[1]!.faculty?.status).toBe('REUSED');
    expect(body.teams.flatMap((t) => t.rows).every((r) => r.status === 'CREATED_USER' && r.invite?.sent && r.invite.link.includes('/accept-invite?token='))).toBe(true);
    expect(body.summary).toMatchObject({ teamsOk: 2, teamsSkipped: 0, usersCreated: 5, studentsPlaced: 4, rowErrors: 0 });
    expect(await count(sql`SELECT count(*) c FROM users WHERE email = ${NEW_FACULTY.email}`)).toBe(1);
    expect(await count(sql`SELECT count(*) c FROM faculty_assignments fa JOIN teams t ON t.id = fa.team_id JOIN faculty_profiles fp ON fp.id = fa.faculty_id JOIN users u ON u.id = fp.user_id WHERE t.name LIKE 'Real Team %' AND u.email = ${NEW_FACULTY.email}`)).toBe(2);
    expect(await count(sql`SELECT count(*) c FROM class_groups WHERE name = 'Alpha' AND class_name = '3BCA B'`)).toBe(1);
    expect(await count(sql`SELECT count(*) c FROM student_profiles sp JOIN class_groups g ON g.id = sp.group_id WHERE g.name = 'Alpha' AND sp.section = '3BCA B'`)).toBe(4);
    expect(await count(sql`SELECT count(*) c FROM faculty_class_assignments fca JOIN class_groups g ON g.id = fca.group_id WHERE g.name = 'Alpha'`)).toBe(1);
    expect(await count(sql`SELECT count(*) c FROM audit_events WHERE action = 'BULK_SETUP_COMMITTED'`)).toBeGreaterThanOrEqual(2);
    expect(await count(sql`SELECT count(*) c FROM users WHERE email = ${a[0]!.email} AND password_hash IS NULL`)).toBe(1);
  });

  it('uses an existing faculty and an existing group by id, and adds coverage without replacing it', async () => {
    const facultyId = await facultyProfileId(FX.users.faculty2.email);
    await db.execute(sql`INSERT INTO class_groups (cycle_id, class_name, name) VALUES (${FX.cycle}, '3BCA C', 'Existing')`);
    const [g] = await rows<{ id: string }>(sql`SELECT id FROM class_groups WHERE name = 'Existing'`);
    await db.execute(sql`INSERT INTO faculty_class_assignments (cycle_id, faculty_id, class_name) VALUES (${FX.cycle}, ${facultyId}, '3BCA Z')`);
    const groups = await count(sql`SELECT count(*) c FROM class_groups`);
    const { body } = await run([{ name: 'Existing Pick', students: [stu(), stu()] }], false, { faculty: { facultyId }, group: { groupId: g!.id } });
    expect(body.teams[0]!.status).toBe('OK');
    expect(body.teams[0]!.faculty?.status).toBe('REUSED');
    expect(await count(sql`SELECT count(*) c FROM class_groups`)).toBe(groups);
    expect(await count(sql`SELECT count(*) c FROM student_profiles WHERE group_id = ${g!.id} AND section = '3BCA C'`)).toBe(2);
    expect(await count(sql`SELECT count(*) c FROM faculty_class_assignments WHERE faculty_id = ${facultyId} AND class_name = '3BCA Z'`)).toBe(1);
    expect(await count(sql`SELECT count(*) c FROM faculty_class_assignments WHERE faculty_id = ${facultyId} AND group_id = ${g!.id}`)).toBe(1);
    // A second batch must not duplicate the coverage row.
    const second = await run([{ name: 'Existing Pick 2', students: [stu(), stu()] }], false, { faculty: { facultyId }, group: { groupId: g!.id } });
    expect(second.status).toBe(200);
    expect(second.body.teams[0]!.status).toBe('OK');
    expect(await count(sql`SELECT count(*) c FROM faculty_class_assignments WHERE faculty_id = ${facultyId} AND group_id = ${g!.id}`)).toBe(1);
  });

  it('reuses a group that already exists when the same class and name are typed again', async () => {
    const first = await run([{ name: 'Same Group 1', students: [stu(), stu()] }], false, { group: { className: '3BCA D', name: 'Twice' } });
    const second = await run([{ name: 'Same Group 2', students: [stu(), stu()] }], false, { group: { className: '3BCA D', name: 'Twice' } });
    for (const r of [first, second]) { expect(r.status).toBe(200); expect(r.body.teams[0]!.status).toBe('OK'); }
    expect(await count(sql`SELECT count(DISTINCT sp.group_id) c FROM student_profiles sp JOIN class_groups g ON g.id = sp.group_id WHERE g.class_name = '3BCA D' AND g.name = 'Twice'`)).toBe(1);
    expect(await count(sql`SELECT count(*) c FROM faculty_class_assignments fca JOIN class_groups g ON g.id = fca.group_id WHERE g.class_name = '3BCA D' AND g.name = 'Twice'`)).toBe(1);
    expect(await count(sql`SELECT count(*) c FROM class_groups WHERE class_name = '3BCA D' AND name = 'Twice'`)).toBe(1);
  });

  it('reuses an existing student with no team, and refuses one who is in another team or has another email', async () => {
    const before = await rows<{ section: string | null; group_id: string | null }>(sql`SELECT section, group_id FROM student_profiles WHERE roll_number = 'T-STU-SPARE'`);
    const reuse = await run([{ name: 'Reuse Team', students: [{ registerNumber: 'T-STU-SPARE' }] }], false, { group: { className: '3BCA Q', name: 'Elsewhere' } });
    const after = await rows<{ section: string | null; group_id: string | null }>(sql`SELECT section, group_id FROM student_profiles WHERE roll_number = 'T-STU-SPARE'`);
    expect(after).toEqual(before);
    expect(reuse.body.teams[0]!.rows[0]!.status).toBe('REUSED');
    // An existing student keeps their own class and group; the batch group only applies to new students.
    expect(await count(sql`SELECT count(*) c FROM student_profiles WHERE roll_number = 'T-STU-SPARE' AND section = '3BCA Q'`)).toBe(0);
    const inTeam = await run([{ name: 'Other Team', students: [{ registerNumber: 'T-STU-A' }] }], false);
    expect(inTeam.body.teams[0]!.status).toBe('SKIPPED');
    expect(inTeam.body.teams[0]!.rows[0]!.code).toBe('STUDENT_ALREADY_ASSIGNED');
    const wrongEmail = await run([{ name: 'Mismatch Team', students: [{ registerNumber: 'T-STU-B', email: 'someone-else@example.test' }] }], false);
    expect(wrongEmail.body.teams[0]!.rows[0]!.code).toBe('EMAIL_MISMATCH');
    expect(await count(sql`SELECT count(*) c FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.name IN ('Other Team','Mismatch Team')`)).toBe(0);
  });

  it('does not create the batch group when every team is skipped', async () => {
    const { body } = await run([{ name: 'All Skipped', students: [{ registerNumber: 'T-NEW-SKIP', name: 'No Email' }] }], false, { group: { className: '3BCA Y', name: 'Never' } });
    expect(body.teams[0]!.status).toBe('SKIPPED');
    expect(await count(sql`SELECT count(*) c FROM class_groups WHERE class_name = '3BCA Y' AND name = 'Never'`)).toBe(0);
  });

  it('skips a team with a bad row whole but saves the good teams', async () => {
    const bad = stu({ email: undefined });
    const { body } = await run([
      { name: 'Good Team', students: [stu(), stu()] },
      { name: 'Bad Team', students: [stu(), bad] },
    ], false);
    expect(body.teams.map((t) => t.status)).toEqual(['OK', 'SKIPPED']);
    expect(body.teams[1]!.faculty?.status).toBe('SKIPPED');
    expect(body.teams[1]!.rows.map((r) => r.status)).toEqual(['SKIPPED', 'ERROR']);
    expect(body.teams[1]!.rows[1]!.code).toBe('MISSING_FIELDS');
    expect(await count(sql`SELECT count(*) c FROM teams WHERE name = 'Good Team'`)).toBe(1);
    expect(await count(sql`SELECT count(*) c FROM teams WHERE name = 'Bad Team'`)).toBe(0);
  });

  it('adds no faculty coverage when every team is skipped', async () => {
    const before = await count(sql`SELECT count(*) c FROM faculty_class_assignments`);
    const { body } = await run([{ name: 'Only Bad', students: [stu({ email: undefined })] }], false, { group: { className: '3BCA E', name: 'Nope' } });
    expect(body.teams[0]!.status).toBe('SKIPPED');
    expect(await count(sql`SELECT count(*) c FROM faculty_class_assignments`)).toBe(before);
  });

  it('enforces the maximum team size and rolls the whole team back', async () => {
    await setMax(2);
    const users = await count(sql`SELECT count(*) c FROM users`);
    const { body } = await run([{ name: 'Big Team', students: [stu(), stu(), stu()] }], false);
    expect(body.teams[0]!.status).toBe('SKIPPED');
    expect(body.teams[0]!.rows.map((r) => r.code).filter(Boolean)).toEqual(['TEAM_FULL']);
    expect(await count(sql`SELECT count(*) c FROM users`)).toBe(users);
    expect(await count(sql`SELECT count(*) c FROM teams WHERE name = 'Big Team'`)).toBe(0);
  });

  it('flags a team below the minimum without blocking it', async () => {
    const { body } = await run([{ name: 'Small Team', students: [stu()] }], false);
    expect(body.teams[0]!.status).toBe('OK');
    expect(body.teams[0]!.fill?.incomplete).toBe(true);
  });

  it('skips a team that is archived and saves nothing for it', async () => {
    const first = await run([{ name: 'Shelved Team', students: [stu(), stu()] }], false);
    expect(first.body.teams[0]!.status).toBe('OK');
    await db.execute(sql`UPDATE teams SET archived_at = now() WHERE name = 'Shelved Team'`);
    const members = () => count(sql`SELECT count(*) c FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.name = 'Shelved Team'`);
    const before = await members();
    const { body } = await run([{ name: 'shelved team', students: [stu()] }], false);
    expect(body.teams[0]!.status).toBe('SKIPPED');
    expect(body.teams[0]!.errors.map((e) => e.code)).toContain('TEAM_ARCHIVED');
    expect(await members()).toBe(before);
  });

  it('previews a new faculty as new once, then as existing for later teams', async () => {
    const fresh = { faculty: { email: `pv-fac-${Date.now()}@example.test`, name: 'Pv Fac' } };
    const { body } = await run([{ name: 'Pv A', students: [stu()] }, { name: 'Pv B', students: [stu()] }], true, fresh);
    expect(body.teams.map((t) => t.faculty?.status)).toEqual(['CREATED_USER', 'REUSED']);
    const real = await run([{ name: 'Pv A', students: [stu()] }, { name: 'Pv B', students: [stu()] }], false, fresh);
    expect(real.body.teams.map((t) => t.faculty?.status)).toEqual(['CREATED_USER', 'REUSED']);
  });

  it('flags accounts that already exist: a different name is ignored, email on another account, student reusing the faculty email', async () => {
    const otherName = await run([{ name: 'Nm Team', students: [{ registerNumber: 'T-STU-A', name: 'Totally Different' }] }], true);
    expect(otherName.body.teams[0]!.rows[0]!.code).toBe('STUDENT_ALREADY_ASSIGNED'); // matched by register number; the name is not compared
    const taken = await run([{ name: 'Tk Team', students: [stu({ email: FX.users.faculty1.email })] }], false);
    expect(taken.body.teams[0]!.rows[0]!.code).toBe('EMAIL_TAKEN');
    const facEmail = await run([{ name: 'Fe Team', students: [stu({ email: NEW_FACULTY.email })] }], true);
    expect(facEmail.body.teams[0]!.status).toBe('SKIPPED');
    expect(facEmail.body.teams[0]!.rows[0]!.code).toBe('DUPLICATE_IN_BATCH');
    expect(await count(sql`SELECT count(*) c FROM teams WHERE name IN ('Tk Team','Fe Team')`)).toBe(0);
  });

  it('rejects a register number repeated within the request', async () => {
    const s = stu();
    const { body } = await run([{ name: 'Dup A', students: [s] }, { name: 'Dup B', students: [{ ...stu(), registerNumber: s.registerNumber }] }], true);
    expect(body.teams.map((t) => t.status)).toEqual(['OK', 'SKIPPED']);
    expect(body.teams[1]!.rows[0]!.code).toBe('STUDENT_IN_TWO_TEAMS');
  });

  it('refuses a faculty email that is not faculty, and a different faculty on an existing team', async () => {
    const asStudent = await run([{ name: 'F1 Team', students: [stu()] }], true, { faculty: { email: FX.users.studentA.email, name: 'X' } });
    expect(asStudent.body.teams[0]!.errors[0]!.code).toBe('FACULTY_EMAIL_NOT_FACULTY');
    const other = await run([{ name: 'Team A', students: [stu()] }], true, { faculty: { facultyId: await facultyProfileId(FX.users.faculty2.email) } });
    expect(other.body.teams[0]!.errors[0]!.code).toBe('FACULTY_MISMATCH');
  });

  it('reports a faculty or group id that does not exist', async () => {
    const noFaculty = await post([{ name: 'X1', students: [stu()] }], true, { faculty: { facultyId: '00000000-0000-4000-8000-000000000999' } });
    expect(noFaculty.status).toBe(400);
    expect(((await noFaculty.json()) as { code?: string }).code).toBe('FACULTY_NOT_FOUND');
    const noGroup = await post([{ name: 'X2', students: [stu()] }], true, { group: { groupId: '00000000-0000-4000-8000-000000000999' } });
    expect(noGroup.status).toBe(400);
    expect(((await noGroup.json()) as { code?: string }).code).toBe('GROUP_NOT_FOUND');
  });

  it('rejects the old payload and a missing or incomplete faculty or group, and ignores stray per-row keys', async () => {
    const url = '/api/admin/teams/bulk?dryRun=true';
    const base = { cycleId: FX.cycle, faculty: NEW_FACULTY, group: NEW_GROUP };
    expect((await mutate(url, admin, 'POST', { cycleId: FX.cycle, teams: [{ name: 'Old', students: [stu()] }] })).status).toBe(400);
    expect((await mutate(url, admin, 'POST', { ...base, group: undefined, teams: [{ name: 'NoGroup', students: [stu()] }] })).status).toBe(400);
    expect((await mutate(url, admin, 'POST', { ...base, faculty: undefined, teams: [{ name: 'NoFac', students: [stu()] }] })).status).toBe(400);
    expect((await mutate(url, admin, 'POST', { ...base, faculty: { email: 'a@example.test' }, teams: [{ name: 'NoName', students: [stu()] }] })).status).toBe(400);
    expect((await mutate(url, admin, 'POST', { ...base, group: { className: '3BCA A' }, teams: [{ name: 'HalfGroup', students: [stu()] }] })).status).toBe(400);
    expect((await mutate(url, admin, 'POST', { ...base, teams: [{ name: 'OldRow', students: [stu({ className: '3BCA A', groupName: 'G1' })] }] })).status).toBe(200);
  });

  it('validates the body, caps rows and is admin-only', async () => {
    expect((await post([], true)).status).toBe(400);
    const many = Array.from({ length: 7 }, (_, i) => ({ name: `T${i}`, students: Array.from({ length: 50 }, () => stu()) }));
    expect((await post(many, true)).status).toBe(400);
    expect((await post([{ name: 'Nope', students: [stu()] }], true, {}, faculty)).status).toBe(403);
    const unknown = await mutate('/api/admin/teams/bulk?dryRun=true', admin, 'POST', { cycleId: '00000000-0000-4000-8000-000000000999', faculty: NEW_FACULTY, group: NEW_GROUP, teams: [{ name: 'x', students: [stu()] }] });
    expect(unknown.status).toBe(404);
  });
});
