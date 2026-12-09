import { describe, it, expect, beforeAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX } from '../support/fixtures';
import { login, mutate, call, type Session } from '../support/http';
import { adminCreateTeam, createStudent, createAdminUser, rows } from '../support/domain';

let admin: Session;
let fac1: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  admin = await login(FX.users.admin.email);
  fac1 = await login(FX.users.faculty1.email);
});

const body = async (res: Response) => (await res.json()) as Record<string, any>;
const del = (id: string, who: Session = admin) => mutate(`/api/users/${id}`, who, 'DELETE');
const exists = async (id: string) => (await rows(sql`SELECT 1 FROM users WHERE id = ${id}`)).length === 1;
const audit = (targetId: string) =>
  rows<{ metadata: Record<string, unknown>; actor_user_id: string }>(
    sql`SELECT metadata, actor_user_id FROM audit_events WHERE action = 'USER_DELETED' AND target_user_id = ${targetId}`);

describe('account delete', () => {
  it('is admin only and needs a CSRF token', async () => {
    const s = await createStudent('ud-rbac');
    expect((await del(s.userId, fac1)).status).toBe(403);
    expect((await call(`/api/users/${s.userId}`, { method: 'DELETE', session: admin })).status).toBe(403);
    expect(await exists(s.userId)).toBe(true);
  });

  it('refuses to delete your own account', async () => {
    const res = await del(FX.users.admin.id);
    expect(res.status).toBe(409);
    expect((await body(res)).code).toBe('CANNOT_DELETE_SELF');
    expect(await exists(FX.users.admin.id)).toBe(true);
  });

  it('returns 404 for an unknown account', async () => {
    expect((await del('00000000-0000-4000-8000-0000000000ff')).status).toBe(404);
  });

  it('deletes an account with no history and writes an audit snapshot', async () => {
    const s = await createStudent('ud-empty');
    const res = await del(s.userId);
    expect(res.status).toBe(200);
    expect(await exists(s.userId)).toBe(false);
    expect((await rows(sql`SELECT 1 FROM student_profiles WHERE id = ${s.profileId}`))).toHaveLength(0);
    const [snap] = await audit(s.userId);
    expect(snap?.actor_user_id).toBe(FX.users.admin.id);
    expect(snap?.metadata).toMatchObject({ email: s.email, role: 'STUDENT', name: 'Student ud-empty' });
  });

  it('deletes another admin account', async () => {
    const other = await createAdminUser('ud-admin2');
    expect((await del(other.userId)).status).toBe(200);
    expect(await exists(other.userId)).toBe(false);
  });

  it('refuses an account with recorded work (409 HAS_HISTORY) and keeps it intact', async () => {
    // Student A submitted a weekly update, so the database refuses the delete.
    const res = await del(FX.users.studentA.id);
    expect(res.status).toBe(409);
    expect((await body(res)).code).toBe('HAS_HISTORY');
    expect(await exists(FX.users.studentA.id)).toBe(true);
    expect((await rows(sql`SELECT 1 FROM student_profiles WHERE user_id = ${FX.users.studentA.id}`))).toHaveLength(1);
    expect(await audit(FX.users.studentA.id)).toHaveLength(0);
    // The account is still usable.
    expect((await login(FX.users.studentA.email)).token).toBeTruthy();
  });

  it('clears the team leader when the leader account is deleted', async () => {
    const s = await createStudent('ud-leader');
    const t = await adminCreateTeam(admin, 'leader-team', FX.cycle, [s.rollNumber]);
    const set = await mutate(`/api/teams/${t}`, admin, 'PATCH', { name: 'leader-team', cycleId: FX.cycle, leaderId: s.profileId });
    expect(set.status).toBe(200);
    expect((await rows<{ leader_id: string | null }>(sql`SELECT leader_id FROM teams WHERE id = ${t}`))[0]?.leader_id).toBe(s.profileId);

    expect((await del(s.userId)).status).toBe(200);
    expect((await rows<{ leader_id: string | null }>(sql`SELECT leader_id FROM teams WHERE id = ${t}`))[0]?.leader_id).toBeNull();
    expect((await rows(sql`SELECT 1 FROM team_members WHERE team_id = ${t}`))).toHaveLength(0);
  });

  it('revokes the deleted account sessions', async () => {
    const s = await createStudent('ud-session');
    const session = await login(s.email);
    expect((await call('/api/me', { session })).status).toBe(200);
    expect((await del(s.userId)).status).toBe(200);
    expect((await call('/api/me', { session })).status).toBe(401);
  });
});
