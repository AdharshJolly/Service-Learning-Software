import { describe, it, expect, beforeAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';
import { rows } from '../support/domain';

let admin: Session;
let fac: Session;
let cycleId: string;
let facultyId: string;
let studentId: string;

const body = async (res: Response) => (await res.json()) as Record<string, any>;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  admin = await login(FX.users.admin.email);
  fac = await login(FX.users.faculty1.email);
  const [c] = await rows<{ id: string }>(sql`SELECT id FROM service_learning_cycles LIMIT 1`);
  cycleId = c!.id;
  const [f] = await rows<{ id: string }>(sql`SELECT id FROM faculty_profiles WHERE user_id = ${FX.users.faculty1.id}`);
  facultyId = f!.id;
  const [s] = await rows<{ id: string }>(sql`SELECT id FROM student_profiles WHERE user_id = ${FX.users.studentA.id}`);
  studentId = s!.id;
  await rows(sql`UPDATE student_profiles SET section = '3BCA A' WHERE id = ${studentId}`);
});

describe('team size settings', () => {
  it('returns defaults, updates and audits', async () => {
    expect(await body(await call('/api/admin/settings', { session: admin }))).toEqual({ minTeamSize: 2, maxTeamSize: 6 });
    const res = await mutate('/api/admin/settings', admin, 'PATCH', { minTeamSize: 3, maxTeamSize: 8 });
    expect(res.status).toBe(200);
    expect(await body(await call('/api/admin/settings', { session: admin }))).toEqual({ minTeamSize: 3, maxTeamSize: 8 });
    const audit = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM audit_events WHERE action = 'SETTINGS_UPDATED'`);
    expect(audit[0]!.n).toBe(1);
    const kinds = await rows<{ k: string }>(sql`SELECT DISTINCT jsonb_typeof(value) k FROM app_settings WHERE key IN ('min_team_size', 'max_team_size')`);
    expect(kinds.map((r) => r.k)).toEqual(['number']);
    await mutate('/api/admin/settings', admin, 'PATCH', { minTeamSize: 2, maxTeamSize: 6 });
  });

  it('rejects invalid ranges and faculty callers', async () => {
    expect((await mutate('/api/admin/settings', admin, 'PATCH', { minTeamSize: 5, maxTeamSize: 3 })).status).toBe(400);
    expect((await mutate('/api/admin/settings', admin, 'PATCH', { minTeamSize: 0, maxTeamSize: 3 })).status).toBe(400);
    expect((await mutate('/api/admin/settings', admin, 'PATCH', { minTeamSize: 1, maxTeamSize: 51 })).status).toBe(400);
    expect((await mutate('/api/admin/settings', fac, 'PATCH', { minTeamSize: 2, maxTeamSize: 6 })).status).toBe(403);
  });
});

describe('class groups', () => {
  let groupId: string;

  it('creates, rejects duplicates, assigns a student and renames', async () => {
    const res = await mutate('/api/admin/class-groups', admin, 'POST', { cycleId, className: '3BCA A', name: 'G1' });
    expect(res.status).toBe(201);
    groupId = (await body(res)).group.id;
    expect((await mutate('/api/admin/class-groups', admin, 'POST', { cycleId, className: '3BCA A', name: 'G1' })).status).toBe(409);

    expect((await mutate(`/api/admin/students/${studentId}/group`, admin, 'PUT', { groupId })).status).toBe(200);
    const list = await body(await call(`/api/admin/classes?cycleId=${cycleId}`, { session: admin }));
    const cls = list.classes.find((c: any) => c.className === '3BCA A');
    expect(cls.groups[0]).toMatchObject({ id: groupId, name: 'G1', studentCount: 1 });

    expect((await mutate(`/api/admin/class-groups/${groupId}`, admin, 'PATCH', { name: 'Group One' })).status).toBe(200);
  });

  it('refuses a group from another class', async () => {
    const other = await body(await mutate('/api/admin/class-groups', admin, 'POST', { cycleId, className: '3BCA B', name: 'X' }));
    const res = await mutate(`/api/admin/students/${studentId}/group`, admin, 'PUT', { groupId: other.group.id });
    expect(res.status).toBe(409);
    expect((await body(res)).code).toBe('GROUP_CLASS_MISMATCH');
  });

  it('clears the group on delete', async () => {
    expect((await mutate(`/api/admin/class-groups/${groupId}`, admin, 'DELETE', undefined)).status).toBe(200);
    const [s] = await rows<{ group_id: string | null }>(sql`SELECT group_id FROM student_profiles WHERE id = ${studentId}`);
    expect(s!.group_id).toBeNull();
    expect((await mutate(`/api/admin/class-groups/${groupId}`, admin, 'DELETE', undefined)).status).toBe(404);
  });
});

describe('faculty class allotment', () => {
  it('replaces a faculty allotment, allows many-to-many and drives suggestions', async () => {
    const g = await body(await mutate('/api/admin/class-groups', admin, 'POST', { cycleId, className: '3BCA A', name: 'G2' }));
    const set = await mutate('/api/admin/faculty-class-assignments', admin, 'PUT', {
      cycleId, facultyId, assignments: [{ className: '3BCA A', groupId: null }, { className: '3BCA A', groupId: g.group.id }, { className: '3BCA A', groupId: null }],
    });
    expect(set.status).toBe(200);
    expect((await body(set)).assignments).toHaveLength(2);

    const list = await body(await call(`/api/admin/classes?cycleId=${cycleId}`, { session: admin }));
    expect(list.classes.find((c: any) => c.className === '3BCA A').faculty).toHaveLength(2);

    const [m] = await rows<{ team_id: string }>(sql`SELECT team_id FROM team_members WHERE student_id = ${studentId}`);
    const sug = await body(await call(`/api/admin/teams/${m!.team_id}/suggested-faculty`, { session: admin }));
    expect(sug.facultyIds).toEqual([facultyId]);

    const cleared = await body(await mutate('/api/admin/faculty-class-assignments', admin, 'PUT', { cycleId, facultyId, assignments: [] }));
    expect(cleared.assignments).toEqual([]);
  });

  it('refuses a group that does not match the class and faculty callers', async () => {
    const g = await body(await mutate('/api/admin/class-groups', admin, 'POST', { cycleId, className: '3BCA A', name: 'G3' }));
    const res = await mutate('/api/admin/faculty-class-assignments', admin, 'PUT', { cycleId, facultyId, assignments: [{ className: '3BCA B', groupId: g.group.id }] });
    expect(res.status).toBe(409);
    expect((await mutate('/api/admin/faculty-class-assignments', fac, 'PUT', { cycleId, facultyId, assignments: [] })).status).toBe(403);
    expect((await call(`/api/admin/classes?cycleId=${cycleId}`, { session: fac })).status).toBe(403);
  });
});
