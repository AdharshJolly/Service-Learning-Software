import { describe, it, expect, beforeAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX, withDb } from '../support/fixtures';
import { login, mutate, type Session } from '../support/http';
import { adminCreateTeam, createStudent, rows } from '../support/domain';

let admin: Session;
beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  admin = await login(FX.users.admin.email);
});

const code = async (res: Response) => ((await res.json()) as { code?: string }).code;
const memberCount = async (studentId: string) =>
  (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM team_members WHERE student_id = ${studentId}`))[0]!.n;

describe('team membership invariant: one team per student (institution-wide)', () => {
  it('allows assigning an unassigned student', async () => {
    const s = await createStudent('mem-ok');
    const res = await mutate('/api/teams', admin, 'POST', { name: 'Ok', cycleId: FX.cycle, studentRollNumbers: [s.rollNumber] });
    expect(res.status).toBe(200);
    expect(await memberCount(s.profileId)).toBe(1);
  });

  it('rejects a duplicate assignment on create and on update with a stable code', async () => {
    const res = await mutate('/api/teams', admin, 'POST', { name: 'Dup', cycleId: FX.cycle, studentRollNumbers: ['T-STU-A'] });
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('STUDENT_ALREADY_ASSIGNED');

    const patch = await mutate(`/api/teams/${FX.teamB}`, admin, 'PATCH', { name: 'Team B', cycleId: FX.cycle, studentRollNumbers: ['T-STU-B', 'T-STU-A'] });
    expect(patch.status).toBe(409);
    expect(await code(patch)).toBe('STUDENT_ALREADY_ASSIGNED');
  });

  it('a failed update rolls back: the team keeps its previous members', async () => {
    const members = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM team_members WHERE team_id = ${FX.teamB}`);
    expect(members[0]!.n).toBe(1);
  });

  it('the database itself rejects a second team for the same student', async () => {
    const s = await createStudent('mem-db');
    const t1 = await adminCreateTeam(admin, 'DB1', FX.cycle);
    const t2 = await adminCreateTeam(admin, 'DB2', FX.cycle);
    await withDb((db) => db.execute(sql`INSERT INTO team_members (team_id, student_id) VALUES (${t1}, ${s.profileId})`));
    await expect(withDb((db) => db.execute(sql`INSERT INTO team_members (team_id, student_id) VALUES (${t2}, ${s.profileId})`)))
      .rejects.toMatchObject({ code: '23505', constraint_name: 'team_members_student_id_unique' });
  });

  it('simultaneous team creations cannot all assign the same student', async () => {
    const s = await createStudent('mem-race-create');
    const results = await Promise.all([1, 2, 3, 4].map((n) =>
      mutate('/api/teams', admin, 'POST', { name: `Race ${n}`, cycleId: FX.cycle, studentRollNumbers: [s.rollNumber] })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) expect(await code(r)).toBe('STUDENT_ALREADY_ASSIGNED');
    expect(await memberCount(s.profileId)).toBe(1);
  });

  it('simultaneous team updates cannot all assign the same student', async () => {
    const s = await createStudent('mem-race-patch');
    const teams = await Promise.all([1, 2, 3].map((n) => adminCreateTeam(admin, `Patch ${n}`, FX.cycle)));
    const results = await Promise.all(teams.map((id, i) =>
      mutate(`/api/teams/${id}`, admin, 'PATCH', { name: `Patch ${i + 1}`, cycleId: FX.cycle, studentRollNumbers: [s.rollNumber] })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) expect(await code(r)).toBe('STUDENT_ALREADY_ASSIGNED');
    expect(await memberCount(s.profileId)).toBe(1);
  });
});
