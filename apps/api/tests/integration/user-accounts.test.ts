import { describe, it, expect, beforeAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';
import { createAdminUser, createStudent, rows } from '../support/domain';

let admin: Session, studentA: Session, faculty1: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [admin, studentA, faculty1] = await Promise.all([login(FX.users.admin.email), login(FX.users.studentA.email), login(FX.users.faculty1.email)]);
});

const setStatus = (s: Session, id: string, status: string) => mutate(`/api/users/${id}/status`, s, 'PATCH', { status });
const code = async (res: Response) => ((await res.json()) as { code?: string }).code;
const userStatus = async (id: string) => (await rows<{ status: string }>(sql`SELECT status FROM users WHERE id = ${id}`))[0]?.status;

describe('authorization', () => {
  it('only admins can change account state or list users', async () => {
    for (const s of [studentA, faculty1]) {
      expect((await setStatus(s, FX.users.spare.id, 'INACTIVE')).status).toBe(403);
      expect((await call('/api/users', { session: s })).status).toBe(403);
    }
    expect((await call(`/api/users/${FX.users.spare.id}/status`, { method: 'PATCH', body: { status: 'INACTIVE' } })).status).toBe(401);
    expect(await userStatus(FX.users.spare.id)).toBe('ACTIVE');
  });

  it('requires CSRF like every mutation', async () => {
    const res = await call(`/api/users/${FX.users.spare.id}/status`, { method: 'PATCH', session: admin, body: { status: 'INACTIVE' } });
    expect(res.status).toBe(403);
    expect(await userStatus(FX.users.spare.id)).toBe('ACTIVE');
  });

  it('the user list never exposes password hashes', async () => {
    const res = await call('/api/users', { session: admin });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(/password|argon2/i);
    const body = JSON.parse(text) as { users: { email: string; name: string | null }[] };
    expect(body.users.find((u) => u.email === FX.users.studentA.email)?.name).toBe('Student A');
  });
});

describe('deactivation / reactivation', () => {
  it('deactivates a user, revokes their sessions immediately and blocks future logins', async () => {
    const victim = await createStudent('acct-1');
    const s1 = await login(victim.email);
    const s2 = await login(victim.email);
    expect((await call('/api/me', { session: s1 })).status).toBe(200);

    const res = await setStatus(admin, victim.userId, 'INACTIVE');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { status: string }; revokedSessions: number };
    expect(body.user.status).toBe('INACTIVE');
    expect(body.revokedSessions).toBe(2);

    expect((await call('/api/me', { session: s1 })).status).toBe(401);
    expect((await call('/api/me', { session: s2 })).status).toBe(401);
    const revoked = await rows<{ n: number }>(sql`SELECT count(*)::int n FROM sessions WHERE user_id = ${victim.userId} AND revoked_at IS NOT NULL`);
    expect(revoked[0]!.n).toBe(2);
    expect((await call('/api/auth/login', { method: 'POST', body: { email: victim.email, password: FX.password } })).status).toBe(401);
  });

  it('repeating the same change is a stable 409 USER_STATE_UNCHANGED', async () => {
    const u = await createStudent('acct-2');
    expect((await setStatus(admin, u.userId, 'INACTIVE')).status).toBe(200);
    const again = await setStatus(admin, u.userId, 'INACTIVE');
    expect(again.status).toBe(409);
    expect(await code(again)).toBe('USER_STATE_UNCHANGED');
    const active = await setStatus(admin, FX.users.studentB.id, 'ACTIVE');
    expect(active.status).toBe(409);
    expect(await code(active)).toBe('USER_STATE_UNCHANGED');
  });

  it('reactivation allows login again but does not resurrect old sessions', async () => {
    const u = await createStudent('acct-3');
    const old = await login(u.email);
    await setStatus(admin, u.userId, 'INACTIVE');
    expect((await setStatus(admin, u.userId, 'ACTIVE')).status).toBe(200);
    expect(await userStatus(u.userId)).toBe('ACTIVE');
    expect((await call('/api/me', { session: old })).status).toBe(401);
    const fresh = await login(u.email);
    expect((await call('/api/me', { session: fresh })).status).toBe(200);
  });

  it('validates the target id and body; unknown users are 404', async () => {
    expect((await setStatus(admin, 'not-a-uuid', 'INACTIVE')).status).toBe(400);
    expect((await setStatus(admin, FX.users.spare.id, 'DELETED')).status).toBe(400);
    expect((await mutate(`/api/users/${FX.users.spare.id}/status`, admin, 'PATCH', { status: 'INACTIVE', role: 'ADMIN' })).status).toBe(400);
    const missing = await setStatus(admin, '00000000-0000-4000-8000-0000000fffff', 'INACTIVE');
    expect(missing.status).toBe(404);
    expect(await code(missing)).toBe('NOT_FOUND');
  });

  it('an admin cannot deactivate themselves', async () => {
    const res = await setStatus(admin, FX.users.admin.id, 'INACTIVE');
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('CANNOT_DEACTIVATE_SELF');
    expect(await userStatus(FX.users.admin.id)).toBe('ACTIVE');
  });

  it('an admin may deactivate another admin', async () => {
    const other = await createAdminUser('acct-admin-2');
    expect((await setStatus(admin, other.userId, 'INACTIVE')).status).toBe(200);
  });

  it('two admins deactivating each other simultaneously cannot leave zero active admins', async () => {
    const a = await createAdminUser('acct-race-a');
    const b = await createAdminUser('acct-race-b');
    const [sa, sb] = await Promise.all([login(a.email), login(b.email)]);
    // Make them the only admins so the invariant is observable.
    await rows(sql`UPDATE users SET status = 'INACTIVE' WHERE role = 'ADMIN' AND id NOT IN (${a.userId}, ${b.userId})`);
    const [r1, r2] = await Promise.all([setStatus(sa, b.userId, 'INACTIVE'), setStatus(sb, a.userId, 'INACTIVE')]);
    expect([r1.status, r2.status].sort()).toEqual([200, 403]);
    const active = await rows<{ n: number }>(sql`SELECT count(*)::int n FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE'`);
    expect(active[0]!.n).toBe(1);
    await rows(sql`UPDATE users SET status = 'ACTIVE' WHERE id = ${FX.users.admin.id}`);
  });
});

describe('historical records', () => {
  it('deactivation keeps the user row and everything attributed to them', async () => {
    const u = await createStudent('acct-hist');
    await rows(sql`INSERT INTO project_status_history (project_id, from_status, to_status, actor_user_id, comment)
      VALUES (${FX.projectA}, NULL, 'PROPOSED', ${u.userId}, 'history by deactivated user')`);
    const team = (await rows<{ id: string }>(sql`SELECT id FROM teams WHERE name = 'Team B'`))[0]!.id;
    expect(team).toBe(FX.teamB);

    expect((await setStatus(admin, u.userId, 'INACTIVE')).status).toBe(200);

    const attributed = await rows<{ email: string; status: string; comment: string }>(sql`
      SELECT u.email, u.status, h.comment FROM project_status_history h JOIN users u ON u.id = h.actor_user_id
      WHERE h.actor_user_id = ${u.userId}`);
    expect(attributed).toEqual([{ email: u.email, status: 'INACTIVE', comment: 'history by deactivated user' }]);
    expect((await rows<{ n: number }>(sql`SELECT count(*)::int n FROM student_profiles WHERE user_id = ${u.userId}`))[0]!.n).toBe(1);
  });

  it('deactivating a team member keeps the team, its updates and memberships intact', async () => {
    const before = await rows<{ w: number; m: number }>(sql`SELECT
      (SELECT count(*)::int FROM weekly_updates WHERE team_id = ${FX.teamB}) w,
      (SELECT count(*)::int FROM team_members WHERE team_id = ${FX.teamB}) m`);
    expect((await setStatus(admin, FX.users.studentB.id, 'INACTIVE')).status).toBe(200);
    const after = await rows<{ w: number; m: number }>(sql`SELECT
      (SELECT count(*)::int FROM weekly_updates WHERE team_id = ${FX.teamB}) w,
      (SELECT count(*)::int FROM team_members WHERE team_id = ${FX.teamB}) m`);
    expect(after).toEqual(before);
    // Admins still see the team's records.
    expect((await call(`/api/teams/${FX.teamB}/weekly-updates`, { session: admin })).status).toBe(200);
  });
});
