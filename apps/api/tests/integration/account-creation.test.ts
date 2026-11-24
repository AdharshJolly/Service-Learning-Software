import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { schema, sql } from '@service-learning/db';
import { db } from '../../src/db';
import { writeTeamSizeSettings } from '../../src/modules/accounts/settings';
import { resetAndSeed, FX } from '../support/fixtures';
import { login, mutate, call, type Session } from '../support/http';
import { rows } from '../support/domain';

let admin: Session;
let faculty: Session;
const setMax = (max: number) => db.transaction((tx) => writeTeamSizeSettings(tx, { minTeamSize: 1, maxTeamSize: max }, FX.users.admin.id));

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
const student = (teamId: string, extra: Record<string, unknown> = {}) => {
  n += 1;
  return { role: 'STUDENT', email: `new${n}@example.test`, name: `New ${n}`, registerNumber: `REG-${n}-${Date.now()}`, className: '3BCA A', teamId, ...extra };
};
const post = (body: unknown) => mutate('/api/users', admin, 'POST', body);
const count = async (q: ReturnType<typeof sql>) => Number((await rows<{ c: string }>(q))[0]!.c);
const profileId = async (roll: string) => (await rows<{ id: string }>(sql`SELECT id FROM student_profiles WHERE roll_number = ${roll}`))[0]!.id;

describe('POST /api/users', () => {
  it('creates a student into a team with an invite, membership and audit rows', async () => {
    const body = student(FX.teamA, { groupName: 'G1' });
    const res = await post(body);
    expect(res.status).toBe(201);
    const out = (await res.json()) as { user: { id: string; teamId: string }; emailSent: boolean; inviteLink: string };
    expect(out.user.teamId).toBe(FX.teamA);
    expect(out.inviteLink).toContain('/accept-invite?token=');
    expect(out.emailSent).toBe(true); // log provider
    const [u] = await rows<{ password_hash: string | null }>(sql`SELECT password_hash FROM users WHERE id = ${out.user.id}`);
    expect(u!.password_hash).toBeNull();
    const [p] = await rows<{ section: string; group_id: string | null }>(sql`SELECT section, group_id FROM student_profiles WHERE user_id = ${out.user.id}`);
    expect(p!.section).toBe('3BCA A');
    expect(p!.group_id).not.toBeNull();
    const actions = (await rows<{ action: string }>(sql`SELECT action FROM audit_events WHERE target_user_id = ${out.user.id}`)).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['USER_CREATED', 'TEAM_MEMBER_ADDED', 'USER_INVITE_SENT']));
    // the invite link actually works
    const token = new URL(out.inviteLink).searchParams.get('token')!;
    expect((await call('/api/auth/accept-invite', { method: 'POST', body: { token, password: 'a-good-password' } })).status).toBe(200);
  });

  it('creates faculty and admin accounts without a team', async () => {
    const f = await post({ role: 'FACULTY', email: 'newfac@example.test', name: 'New Fac', employeeId: 'EMP-9' });
    expect(f.status).toBe(201);
    const a = await post({ role: 'ADMIN', email: 'newadmin@example.test', name: 'New Admin' });
    expect(a.status).toBe(201);
    expect(await count(sql`SELECT count(*) c FROM faculty_profiles WHERE employee_id = 'EMP-9'`)).toBe(1);
    expect(await count(sql`SELECT count(*) c FROM admin_profiles WHERE name = 'New Admin'`)).toBe(1);
  });

  it('/api/me returns the admin profile name for an admin account', async () => {
    await rows(sql`INSERT INTO admin_profiles (user_id, name) VALUES (${FX.users.admin.id}, 'Seed Admin') ON CONFLICT (user_id) DO UPDATE SET name = 'Seed Admin'`);
    const me = (await (await call('/api/me', { session: admin })).json()) as { user: { role: string; profile: { name: string } | null } };
    expect(me.user.role).toBe('ADMIN');
    expect(me.user.profile?.name).toBe('Seed Admin');
  });

  it('rejects duplicate email, register number and employee id with stable codes and no orphan rows', async () => {
    const s = student(FX.teamA);
    expect((await post(s)).status).toBe(201);
    const before = await count(sql`SELECT count(*) c FROM users`);
    const dupEmail = await post({ ...student(FX.teamA), email: s.email });
    expect(dupEmail.status).toBe(409);
    expect(((await dupEmail.json()) as { code: string }).code).toBe('EMAIL_TAKEN');
    const dupReg = await post({ ...student(FX.teamA), registerNumber: s.registerNumber });
    expect(((await dupReg.json()) as { code: string }).code).toBe('REGISTER_NUMBER_TAKEN');
    const firstEmp = await post({ role: 'FACULTY', email: 'f-dup@example.test', name: 'X', employeeId: 'EMP-DUP' });
    expect(firstEmp.status).toBe(201);
    const dupEmp = await post({ role: 'FACULTY', email: 'f-dup2@example.test', name: 'X', employeeId: 'EMP-DUP' });
    expect(dupEmp.status).toBe(409);
    expect(((await dupEmp.json()) as { code: string }).code).toBe('EMPLOYEE_ID_TAKEN');
    expect(await count(sql`SELECT count(*) c FROM users`)).toBe(before + 1);
  });

  it('refuses a student without a team, with an unknown team and into a full team', async () => {
    const { teamId: _t, ...noTeam } = student(FX.teamA);
    expect((await post(noTeam)).status).toBe(400);
    const unknown = await post(student('00000000-0000-4000-8000-000000000999'));
    expect(unknown.status).toBe(404);
    const users = await count(sql`SELECT count(*) c FROM users`);
    const size = await count(sql`SELECT count(*) c FROM team_members WHERE team_id = ${FX.teamA}`);
    await setMax(size);
    const full = await post(student(FX.teamA));
    expect(full.status).toBe(409);
    expect(((await full.json()) as { code: string }).code).toBe('TEAM_FULL');
    expect(await count(sql`SELECT count(*) c FROM users`)).toBe(users); // rolled back, no orphan user
  });

  it('is admin-only', async () => {
    expect((await mutate('/api/users', faculty, 'POST', student(FX.teamA))).status).toBe(403);
  });
});

describe('team members', () => {
  it('admin adds, moves and removes a student; each change is audited', async () => {
    const spareId = await profileId('T-STU-SPARE');
    const add = await mutate(`/api/teams/${FX.teamA}/members`, admin, 'POST', { studentId: spareId });
    expect(add.status).toBe(201);
    expect((await mutate(`/api/teams/${FX.teamA}/members`, admin, 'POST', { studentId: spareId })).status).toBe(409);
    const move = await mutate(`/api/teams/${FX.teamA}/members/${spareId}/move`, admin, 'POST', { toTeamId: FX.teamB });
    expect(move.status).toBe(200);
    expect(await count(sql`SELECT count(*) c FROM team_members WHERE student_id = ${spareId} AND team_id = ${FX.teamB}`)).toBe(1);
    // not in team A any more
    expect((await mutate(`/api/teams/${FX.teamA}/members/${spareId}`, admin, 'DELETE')).status).toBe(404);
    expect((await mutate(`/api/teams/${FX.teamB}/members/${spareId}`, admin, 'DELETE')).status).toBe(200);
    const actions = (await rows<{ action: string }>(sql`SELECT action FROM audit_events WHERE target_user_id = ${FX.users.spare.id} ORDER BY created_at`)).map((a) => a.action);
    expect(actions).toEqual(['TEAM_MEMBER_ADDED', 'TEAM_MEMBER_MOVED', 'TEAM_MEMBER_REMOVED']);
  });

  it('blocks add and move into a full team with TEAM_FULL and changes nothing', async () => {
    const spareId = await profileId('T-STU-SPARE');
    const size = await count(sql`SELECT count(*) c FROM team_members WHERE team_id = ${FX.teamB}`);
    await setMax(size);
    const add = await mutate(`/api/teams/${FX.teamB}/members`, admin, 'POST', { studentId: spareId });
    expect(add.status).toBe(409);
    expect(((await add.json()) as { code: string }).code).toBe('TEAM_FULL');
    const aId = await profileId('T-STU-A');
    const move = await mutate(`/api/teams/${FX.teamA}/members/${aId}/move`, admin, 'POST', { toTeamId: FX.teamB });
    expect(move.status).toBe(409);
    expect(await count(sql`SELECT count(*) c FROM team_members WHERE student_id = ${aId} AND team_id = ${FX.teamA}`)).toBe(1);
  });

  it('removing the leader clears the leader', async () => {
    const aId = await profileId('T-STU-A');
    await db.update(schema.teams).set({ leaderId: aId }).where(sql`${schema.teams.id} = ${FX.teamA}`);
    expect((await mutate(`/api/teams/${FX.teamA}/members/${aId}`, admin, 'DELETE')).status).toBe(200);
    const [t] = await rows<{ leader_id: string | null }>(sql`SELECT leader_id FROM teams WHERE id = ${FX.teamA}`);
    expect(t!.leader_id).toBeNull();
    expect((await mutate(`/api/teams/${FX.teamA}/members`, admin, 'POST', { studentId: aId })).status).toBe(201);
  });

  it('faculty cannot change rosters', async () => {
    const spareId = await profileId('T-STU-SPARE');
    expect((await mutate(`/api/teams/${FX.teamA}/members`, faculty, 'POST', { studentId: spareId })).status).toBe(403);
    expect((await mutate(`/api/teams/${FX.teamA}/members/${spareId}/move`, faculty, 'POST', { toTeamId: FX.teamB })).status).toBe(403);
  });

  it('createTeam enforces the maximum size', async () => {
    await setMax(1);
    const res = await mutate('/api/teams', admin, 'POST', { name: 'Too big', cycleId: FX.cycle, studentRollNumbers: ['T-STU-SPARE', 'T-STU-A'] });
    expect([409]).toContain(res.status);
    expect(await count(sql`SELECT count(*) c FROM teams WHERE name = 'Too big'`)).toBe(0);
  });
});
