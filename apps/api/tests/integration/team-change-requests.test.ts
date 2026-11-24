import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX, withDb } from '../support/fixtures';
import { login, mutate, call, type Session } from '../support/http';
import { adminCreateTeam, createStudent, rows } from '../support/domain';

let admin: Session;
let fac1: Session;
let fac2: Session;
let student: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  admin = await login(FX.users.admin.email);
  fac1 = await login(FX.users.faculty1.email);
  fac2 = await login(FX.users.faculty2.email);
  student = await login(FX.users.studentA.email);
});

afterAll(async () => {
  await setMax(6);
});

const body = async (res: Response) => (await res.json()) as Record<string, any>;
const setMax = (n: number) =>
  withDb((db) => db.execute(sql`INSERT INTO app_settings (key, value) VALUES ('max_team_size', ${JSON.stringify(n)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`));
const teamOf = async (studentId: string) =>
  (await rows<{ team_id: string }>(sql`SELECT team_id FROM team_members WHERE student_id = ${studentId}`))[0]?.team_id;

/** A fresh student placed in teamA (supervised by faculty1) and an empty target team. */
async function setup(key: string) {
  const s = await createStudent(key);
  await withDb((db) => db.execute(sql`INSERT INTO team_members (team_id, student_id) VALUES (${FX.teamA}, ${s.profileId})`));
  const target = await adminCreateTeam(admin, `Target ${key}`, FX.cycle);
  return { s, target };
}
const request = (who: Session, studentId: string, toTeamId: string, reason = 'Better fit for the project') =>
  mutate('/api/faculty/team-change-requests', who, 'POST', { studentId, toTeamId, reason });

describe('team change requests: access control', () => {
  it('only faculty can raise; only admin can decide', async () => {
    const { s, target } = await setup('cr-rbac');
    expect((await request(student, s.profileId, target)).status).toBe(403);
    expect((await request(admin, s.profileId, target)).status).toBe(403);
    const created = await request(fac1, s.profileId, target);
    expect(created.status).toBe(201);
    const id = (await body(created)).request.id as string;
    expect((await mutate(`/api/admin/team-change-requests/${id}/approve`, fac1, 'POST', {})).status).toBe(403);
    expect((await call('/api/admin/team-change-requests', { session: fac1 })).status).toBe(403);
    expect((await call('/api/faculty/team-change-requests', { session: admin })).status).toBe(403);
  });

  it('rejects mutations without a CSRF token', async () => {
    const { s, target } = await setup('cr-csrf');
    const res = await call('/api/faculty/team-change-requests', { method: 'POST', session: fac1, body: { studentId: s.profileId, toTeamId: target, reason: 'No csrf here' } });
    expect(res.status).toBe(403);
  });

  it('faculty who do not supervise the student team cannot request', async () => {
    const { s, target } = await setup('cr-foreign');
    expect((await request(fac2, s.profileId, target)).status).toBe(403);
  });
});

describe('team change requests: raising', () => {
  it('allows one pending request per student', async () => {
    const { s, target } = await setup('cr-dup');
    expect((await request(fac1, s.profileId, target)).status).toBe(201);
    const again = await request(fac1, s.profileId, target);
    expect(again.status).toBe(409);
    expect((await body(again)).code).toBe('REQUEST_ALREADY_PENDING');
  });

  it('rejects the same team, an unknown team and a blank reason', async () => {
    const { s } = await setup('cr-bad');
    expect((await body(await request(fac1, s.profileId, FX.teamA))).code).toBe('SAME_TEAM');
    expect((await request(fac1, s.profileId, '00000000-0000-4000-8000-000000000999')).status).toBe(404);
    expect((await request(fac1, s.profileId, FX.teamB, 'x')).status).toBe(400);
  });

  it('lists only the requesting faculty member\'s requests and lets them cancel a pending one', async () => {
    const { s, target } = await setup('cr-cancel');
    const id = (await body(await request(fac1, s.profileId, target))).request.id as string;
    const mine = await body(await call('/api/faculty/team-change-requests', { session: fac1 }));
    expect(mine.requests.some((r: any) => r.id === id)).toBe(true);
    const theirs = await body(await call('/api/faculty/team-change-requests', { session: fac2 }));
    expect(theirs.requests.some((r: any) => r.id === id)).toBe(false);
    expect((await mutate(`/api/faculty/team-change-requests/${id}`, fac2, 'DELETE')).status).toBe(404);
    expect((await mutate(`/api/faculty/team-change-requests/${id}`, fac1, 'DELETE')).status).toBe(200);
    expect((await mutate(`/api/faculty/team-change-requests/${id}`, fac1, 'DELETE')).status).toBe(409);
    // after cancelling, a new request is allowed again
    expect((await request(fac1, s.profileId, target)).status).toBe(201);
  });
});

describe('team change requests: targets', () => {
  it('lists same-cycle teams with fill for a supervising faculty member only', async () => {
    const { target } = await setup('cr-targets');
    const ok = await call(`/api/faculty/teams/${FX.teamA}/change-targets`, { session: fac1 });
    expect(ok.status).toBe(200);
    const data = await body(ok);
    expect(data.teams.some((t: any) => t.id === target && t.fill.max > 0)).toBe(true);
    expect(data.teams.some((t: any) => t.id === FX.teamA)).toBe(false);
    expect((await call(`/api/faculty/teams/${FX.teamA}/change-targets`, { session: fac2 })).status).toBe(403);
  });
});

describe('team change requests: decisions', () => {
  it('approve moves the student, audits it and notifies the requester', async () => {
    const { s, target } = await setup('cr-approve');
    const id = (await body(await request(fac1, s.profileId, target))).request.id as string;
    const inbox = await body(await call('/api/admin/team-change-requests?status=PENDING', { session: admin }));
    expect(inbox.requests.some((r: any) => r.id === id)).toBe(true);
    expect(inbox.pendingCount).toBeGreaterThan(0);

    const res = await mutate(`/api/admin/team-change-requests/${id}/approve`, admin, 'POST', {});
    expect(res.status).toBe(200);
    expect(await teamOf(s.profileId)).toBe(target);
    const audit = await rows<{ action: string }>(sql`SELECT action FROM audit_events WHERE metadata::text LIKE ${'%' + id + '%'} ORDER BY created_at`);
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['TEAM_CHANGE_REQUESTED', 'TEAM_MEMBER_MOVED', 'TEAM_CHANGE_APPROVED']));
    const notes = await rows<{ type: string; recipient_user_id: string }>(sql`SELECT type, recipient_user_id FROM notifications WHERE type = 'TEAM_CHANGE_APPROVED' AND recipient_user_id = ${FX.users.faculty1.id}`);
    expect(notes.length).toBeGreaterThan(0);

    expect((await mutate(`/api/admin/team-change-requests/${id}/approve`, admin, 'POST', {})).status).toBe(409);
  });

  it('approving into a full team returns TEAM_FULL, leaves the request pending and does not move', async () => {
    const { s, target } = await setup('cr-full');
    const filler = await createStudent('cr-full-filler');
    await withDb((db) => db.execute(sql`INSERT INTO team_members (team_id, student_id) VALUES (${target}, ${filler.profileId})`));
    const id = (await body(await request(fac1, s.profileId, target))).request.id as string;
    await setMaxFor(1);
    try {
      const res = await mutate(`/api/admin/team-change-requests/${id}/approve`, admin, 'POST', {});
      expect(res.status).toBe(409);
      expect((await body(res)).code).toBe('TEAM_FULL');
    } finally {
      await setMaxFor(6);
    }
    expect(await teamOf(s.profileId)).toBe(FX.teamA);
    const [row] = await rows<{ status: string }>(sql`SELECT status FROM team_change_requests WHERE id = ${id}`);
    expect(row!.status).toBe('PENDING');
  });

  it('approve fails as stale when the student has already moved', async () => {
    const { s, target } = await setup('cr-stale');
    const id = (await body(await request(fac1, s.profileId, target))).request.id as string;
    const other = await adminCreateTeam(admin, 'Elsewhere cr-stale', FX.cycle);
    expect((await mutate(`/api/teams/${FX.teamA}/members/${s.profileId}/move`, admin, 'POST', { toTeamId: other })).status).toBe(200);
    const res = await mutate(`/api/admin/team-change-requests/${id}/approve`, admin, 'POST', {});
    expect(res.status).toBe(409);
    expect((await body(res)).code).toBe('REQUEST_STALE');
    expect(await teamOf(s.profileId)).toBe(other);
  });

  it('reject needs a note, keeps the student where they are and notifies the requester', async () => {
    const { s, target } = await setup('cr-reject');
    const id = (await body(await request(fac1, s.profileId, target))).request.id as string;
    expect((await mutate(`/api/admin/team-change-requests/${id}/reject`, admin, 'POST', {})).status).toBe(400);
    const res = await mutate(`/api/admin/team-change-requests/${id}/reject`, admin, 'POST', { note: 'Team is balanced already' });
    expect(res.status).toBe(200);
    expect(await teamOf(s.profileId)).toBe(FX.teamA);
    const [row] = await rows<{ status: string; decision_note: string }>(sql`SELECT status, decision_note FROM team_change_requests WHERE id = ${id}`);
    expect(row).toMatchObject({ status: 'REJECTED', decision_note: 'Team is balanced already' });
    const notes = await rows<{ body: string }>(sql`SELECT metadata::text AS body FROM notifications WHERE type = 'TEAM_CHANGE_REJECTED' AND recipient_user_id = ${FX.users.faculty1.id}`);
    expect(notes.some((n) => n.body.includes('Team is balanced already'))).toBe(true);
    expect((await mutate(`/api/faculty/team-change-requests/${id}`, fac1, 'DELETE')).status).toBe(409);
  });
});

const setMaxFor = setMax;
