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
  return { registerNumber: `B-${n}-${Date.now()}`, name: `Bulk ${n}`, email: `bulk${n}-${Date.now()}@example.test`, className: '3BCA A', ...extra };
};
type Res = {
  dryRun: boolean;
  summary: Record<string, number>;
  teams: { name: string; status: string; teamCreated: boolean; errors: { code: string }[]; faculty?: { status: string }; fill?: { size: number; incomplete: boolean }; rows: { status: string; code?: string; invite?: { sent: boolean; link: string } }[] }[];
};
const run = async (teams: unknown[], dryRun: boolean, session = admin) => {
  const res = await mutate(`/api/admin/teams/bulk?dryRun=${dryRun}`, session, 'POST', { cycleId: FX.cycle, teams });
  return { status: res.status, body: (await res.json()) as Res };
};

describe('POST /api/admin/teams/bulk', () => {
  it('dry run reports the outcome and saves nothing', async () => {
    const users = await count(sql`SELECT count(*) c FROM users`);
    const teams = await count(sql`SELECT count(*) c FROM teams`);
    const { status, body } = await run([{ name: 'Dry Team', faculty: { email: 'dry-fac@example.test', name: 'Dry Fac' }, students: [stu(), stu(), stu({ groupName: 'G9' })] }], true);
    expect(status).toBe(200);
    expect(body.dryRun).toBe(true);
    expect(body.teams[0]!.status).toBe('OK');
    expect(body.teams[0]!.teamCreated).toBe(true);
    expect(body.teams[0]!.rows.map((r) => r.status)).toEqual(['CREATED_USER', 'CREATED_USER', 'CREATED_USER']);
    expect(body.teams[0]!.fill?.size).toBe(3);
    expect(await count(sql`SELECT count(*) c FROM users`)).toBe(users);
    expect(await count(sql`SELECT count(*) c FROM teams`)).toBe(teams);
    expect(await count(sql`SELECT count(*) c FROM class_groups WHERE name = 'G9'`)).toBe(0);
  });

  it('commit creates users, team, faculty, memberships, invites and audit rows', async () => {
    const students = [stu(), stu({ groupName: 'G1' })];
    const { status, body } = await run([{ name: 'Real Team', faculty: { email: 'real-fac@example.test', name: 'Real Fac' }, students }], false);
    expect(status).toBe(200);
    const t = body.teams[0]!;
    expect(t.status).toBe('OK');
    expect(t.faculty?.status).toBe('CREATED_USER');
    expect(t.rows.every((r) => r.status === 'CREATED_USER' && r.invite?.sent && r.invite.link.includes('/accept-invite?token='))).toBe(true);
    expect(body.summary).toMatchObject({ teamsOk: 1, teamsSkipped: 0, usersCreated: 3, studentsPlaced: 2, rowErrors: 0 });
    expect(await count(sql`SELECT count(*) c FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.name = 'Real Team'`)).toBe(2);
    expect(await count(sql`SELECT count(*) c FROM faculty_assignments fa JOIN teams t ON t.id = fa.team_id WHERE t.name = 'Real Team'`)).toBe(1);
    expect(await count(sql`SELECT count(*) c FROM class_groups WHERE name = 'G1'`)).toBe(1);
    expect(await count(sql`SELECT count(*) c FROM audit_events WHERE action = 'BULK_SETUP_COMMITTED'`)).toBeGreaterThanOrEqual(1);
    expect(await count(sql`SELECT count(*) c FROM users WHERE email = ${students[0]!.email} AND password_hash IS NULL`)).toBe(1);
  });

  it('reuses an existing student with no team, and refuses one who is in another team or has another email', async () => {
    const reuse = await run([{ name: 'Reuse Team', students: [{ registerNumber: 'T-STU-SPARE' }] }], false);
    expect(reuse.body.teams[0]!.rows[0]!.status).toBe('REUSED');
    const inTeam = await run([{ name: 'Other Team', students: [{ registerNumber: 'T-STU-A' }] }], false);
    expect(inTeam.body.teams[0]!.status).toBe('SKIPPED');
    expect(inTeam.body.teams[0]!.rows[0]!.code).toBe('STUDENT_ALREADY_ASSIGNED');
    const wrongEmail = await run([{ name: 'Mismatch Team', students: [{ registerNumber: 'T-STU-B', email: 'someone-else@example.test' }] }], false);
    expect(wrongEmail.body.teams[0]!.rows[0]!.code).toBe('EMAIL_MISMATCH');
    expect(await count(sql`SELECT count(*) c FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.name IN ('Other Team','Mismatch Team')`)).toBe(0);
  });

  it('skips a team with a bad row whole but saves the good teams', async () => {
    const bad = stu({ email: undefined });
    const { body } = await run([
      { name: 'Good Team', students: [stu(), stu()] },
      { name: 'Bad Team', faculty: { email: 'skipfac@example.test', name: 'Skip Fac' }, students: [stu(), bad] },
    ], false);
    expect(body.teams.map((t) => t.status)).toEqual(['OK', 'SKIPPED']);
    expect(body.teams[1]!.faculty?.status).toBe('SKIPPED');
    expect(body.teams[1]!.rows.map((r) => r.status)).toEqual(['SKIPPED', 'ERROR']);
    expect(body.teams[1]!.rows[1]!.code).toBe('MISSING_FIELDS');
    expect(await count(sql`SELECT count(*) c FROM teams WHERE name = 'Good Team'`)).toBe(1);
    expect(await count(sql`SELECT count(*) c FROM teams WHERE name = 'Bad Team'`)).toBe(0);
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
    const { body } = await run([{ name: 'shelved team', faculty: { email: 'shelf-fac@example.test', name: 'Shelf Fac' }, students: [stu()] }], false);
    expect(body.teams[0]!.status).toBe('SKIPPED');
    expect(body.teams[0]!.errors.map((e) => e.code)).toContain('TEAM_ARCHIVED');
    expect(await members()).toBe(before);
    expect(await count(sql`SELECT count(*) c FROM users WHERE email = 'shelf-fac@example.test'`)).toBe(0);
  });

  it('rejects a register number repeated within the request', async () => {
    const s = stu();
    const { body } = await run([{ name: 'Dup A', students: [s] }, { name: 'Dup B', students: [{ ...stu(), registerNumber: s.registerNumber }] }], true);
    expect(body.teams.map((t) => t.status)).toEqual(['OK', 'SKIPPED']);
    expect(body.teams[1]!.rows[0]!.code).toBe('STUDENT_IN_TWO_TEAMS');
  });

  it('refuses a faculty email that is not faculty, and a different faculty on an existing team', async () => {
    const asStudent = await run([{ name: 'F1 Team', faculty: { email: FX.users.studentA.email, name: 'X' }, students: [stu()] }], true);
    expect(asStudent.body.teams[0]!.errors[0]!.code).toBe('FACULTY_EMAIL_NOT_FACULTY');
    const other = await run([{ name: 'Team A', faculty: { email: FX.users.faculty2.email, name: 'X' }, students: [stu()] }], true);
    expect(other.body.teams[0]!.errors[0]!.code).toBe('FACULTY_MISMATCH');
  });

  it('needs a faculty name only when the faculty account does not exist yet', async () => {
    const existing = await run([{ name: 'Fac Existing', faculty: { email: FX.users.faculty2.email }, students: [stu()] }], true);
    expect(existing.status).toBe(200);
    expect(existing.body.teams[0]!.status).toBe('OK');
    expect(existing.body.teams[0]!.faculty?.status).toBe('REUSED');
    const missing = await run([{ name: 'Fac Missing', faculty: { email: 'nobody-yet@example.test' }, students: [stu()] }], true);
    expect(missing.body.teams[0]!.errors[0]!.code).toBe('FACULTY_NAME_REQUIRED');
    expect(missing.body.teams[0]!.status).toBe('SKIPPED');
  });

  it('validates the body, caps rows and is admin-only', async () => {
    expect((await mutate('/api/admin/teams/bulk?dryRun=true', admin, 'POST', { cycleId: FX.cycle, teams: [] })).status).toBe(400);
    const many = Array.from({ length: 7 }, (_, i) => ({ name: `T${i}`, students: Array.from({ length: 50 }, () => stu()) }));
    expect((await mutate('/api/admin/teams/bulk?dryRun=true', admin, 'POST', { cycleId: FX.cycle, teams: many })).status).toBe(400);
    expect((await run([{ name: 'Nope', students: [stu()] }], true, faculty)).status).toBe(403);
    const unknown = await mutate('/api/admin/teams/bulk?dryRun=true', admin, 'POST', { cycleId: '00000000-0000-4000-8000-000000000999', teams: [{ name: 'x', students: [stu()] }] });
    expect(unknown.status).toBe(404);
  });
});
