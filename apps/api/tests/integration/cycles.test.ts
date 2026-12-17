import { describe, it, expect, beforeAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX } from '../support/fixtures';
import { login, call, mutate, type Session } from '../support/http';
import { adminCreateCycle, rows, weeklyBody } from '../support/domain';

let admin: Session;
let student: Session;
let faculty: Session;
let cycle2: string;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (res: Response) => (await res.json()) as any;
const status = async (id: string) => (await rows<{ status: string }>(sql`SELECT status FROM service_learning_cycles WHERE id = ${id}`))[0]!.status;
const trySave = () => mutate('/api/weekly-updates', student, 'POST', weeklyBody(FX.teamA, 7, 'DRAFT'));
const as = (session: Session) => ({ session });

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  admin = await login(FX.users.admin.email);
  student = await login(FX.users.studentA.email);
  faculty = await login(FX.users.faculty1.email);
});

describe('current cycle', () => {
  it('a new cycle is a draft when one is already current, and the current one keeps running', async () => {
    cycle2 = await adminCreateCycle(admin, 'Next year');
    expect(await status(cycle2)).toBe('DRAFT');
    expect(await status(FX.cycle)).toBe('ACTIVE');
    expect((await body(await call('/api/cycles', as(admin)))).currentCycleId).toBe(FX.cycle);
  });

  it('team creation defaults to the current cycle and an explicit cycle still works', async () => {
    const res = await mutate('/api/teams', admin, 'POST', { name: 'Default cycle team' });
    expect((await body(res)).team.cycleId).toBe(FX.cycle);
    const other = await mutate('/api/teams', admin, 'POST', { name: 'Explicit cycle team', cycleId: cycle2 });
    expect((await body(other)).team.cycleId).toBe(cycle2);
  });

  it('a student in the current cycle can write', async () => {
    expect(await body(await call('/api/me/cycle-access', as(student)))).toMatchObject({ isCurrent: true, canEdit: true });
  });

  it('only an admin can switch the current cycle', async () => {
    expect((await mutate(`/api/cycles/${cycle2}/activate`, faculty, 'POST')).status).toBe(403);
    expect((await mutate(`/api/cycles/${cycle2}/activate`, student, 'POST')).status).toBe(403);
  });

  it('switching completes the old cycle and activates the new one', async () => {
    expect((await mutate(`/api/cycles/${cycle2}/activate`, admin, 'POST')).status).toBe(200);
    expect(await status(cycle2)).toBe('ACTIVE');
    expect(await status(FX.cycle)).toBe('COMPLETED');
    expect(await rows(sql`SELECT 1 FROM service_learning_cycles WHERE status = 'ACTIVE'`)).toHaveLength(1);
    expect(await rows(sql`SELECT 1 FROM audit_events WHERE action = 'CYCLE_ACTIVATED'`)).toHaveLength(1);
  });

  it('activating the already-current cycle is a no-op', async () => {
    expect((await mutate(`/api/cycles/${cycle2}/activate`, admin, 'POST')).status).toBe(200);
    expect(await rows(sql`SELECT 1 FROM audit_events WHERE action = 'CYCLE_ACTIVATED'`)).toHaveLength(1);
  });

  it('team creation now lands in the new current cycle', async () => {
    const res = await mutate('/api/teams', admin, 'POST', { name: 'After switch' });
    expect((await body(res)).team.cycleId).toBe(cycle2);
  });
});

describe('read-only students and edit windows', () => {
  let requestId: string;

  beforeAll(async () => {
    // A started project, so a permitted weekly-update save really succeeds (otherwise it would 409 PROJECT_NOT_STARTED).
    await rows(sql`UPDATE projects SET status = 'IN_PROGRESS', started_at = now() - interval '9 weeks' WHERE team_id = ${FX.teamA}`);
  });

  it('a student in a past cycle can read but not write', async () => {
    expect((await call('/api/teams', as(student))).status).toBe(200);
    const res = await trySave();
    expect(res.status).toBe(403);
    expect((await body(res)).code).toBe('CYCLE_READ_ONLY');
    expect(await body(await call('/api/me/cycle-access', as(student)))).toMatchObject({ isCurrent: false, canEdit: false, editWindow: null });
  });

  it('rejects a too-short reason', async () => {
    expect((await mutate('/api/edit-access-requests', student, 'POST', { reason: 'x' })).status).toBe(400);
  });

  it('student requests access once and admins are notified', async () => {
    const res = await mutate('/api/edit-access-requests', student, 'POST', { reason: 'Need to fix my report' });
    expect(res.status).toBe(201);
    requestId = (await body(res)).request.id;
    expect((await mutate('/api/edit-access-requests', student, 'POST', { reason: 'Another one please' })).status).toBe(409);
    expect(await rows(sql`SELECT 1 FROM domain_events WHERE type = 'EDIT_ACCESS_REQUESTED'`)).not.toHaveLength(0);
    const list = await body(await call('/api/admin/edit-access-requests?status=PENDING', as(admin)));
    expect(list.pendingCount).toBe(1);
    expect(list.requests[0]).toMatchObject({ id: requestId, reason: 'Need to fix my report' });
  });

  it('only an admin may decide, and only for 15 or 30 minutes', async () => {
    expect((await mutate(`/api/admin/edit-access-requests/${requestId}/approve`, admin, 'POST', { durationMinutes: 20 })).status).toBe(400);
    expect((await mutate(`/api/admin/edit-access-requests/${requestId}/approve`, student, 'POST', { durationMinutes: 15 })).status).toBe(403);
  });

  it('approval opens a window, writes work, and the window expires on its own', async () => {
    expect((await mutate(`/api/admin/edit-access-requests/${requestId}/approve`, admin, 'POST', { durationMinutes: 15 })).status).toBe(200);
    const state = await body(await call('/api/me/cycle-access', as(student)));
    expect(state.canEdit).toBe(true);
    expect(state.editWindow.requestId).toBe(requestId);
    expect([200, 201]).toContain((await trySave()).status);

    // A grant belongs to the cycle it was issued for: the same student in another non-current cycle gets nothing.
    const other = await adminCreateCycle(admin, 'Grant scope draft');
    await rows(sql`UPDATE teams SET cycle_id = ${other} WHERE id = ${FX.teamA}`);
    expect(await body(await call('/api/me/cycle-access', as(student)))).toMatchObject({ canEdit: false, editWindow: null });
    expect((await trySave()).status).toBe(403);
    await rows(sql`UPDATE teams SET cycle_id = ${FX.cycle} WHERE id = ${FX.teamA}`);

    await rows(sql`UPDATE edit_access_requests SET expires_at = now() - interval '1 minute' WHERE id = ${requestId}`);
    const after = await trySave();
    expect(after.status).toBe(403);
    expect((await body(after)).code).toBe('CYCLE_READ_ONLY');
    expect(await body(await call('/api/me/cycle-access', as(student)))).toMatchObject({ canEdit: false, editWindow: null });
  });

  it('a decided request cannot be decided again', async () => {
    const res = await mutate(`/api/admin/edit-access-requests/${requestId}/reject`, admin, 'POST');
    expect(res.status).toBe(409);
    expect((await body(res)).code).toBe('REQUEST_NOT_PENDING');
  });

  it('a rejected request keeps the student read-only; a pending one can be cancelled', async () => {
    const r1 = (await body(await mutate('/api/edit-access-requests', student, 'POST', { reason: 'Second attempt here' }))).request.id as string;
    expect((await mutate(`/api/admin/edit-access-requests/${r1}/reject`, admin, 'POST')).status).toBe(200);
    expect((await trySave()).status).toBe(403);
    const r2 = (await body(await mutate('/api/edit-access-requests', student, 'POST', { reason: 'Third attempt here' }))).request.id as string;
    expect((await mutate(`/api/edit-access-requests/${r2}/cancel`, student, 'POST')).status).toBe(200);
    expect(await rows(sql`SELECT 1 FROM edit_access_requests WHERE status = 'PENDING'`)).toHaveLength(0);
  });

  it('a student whose cycle is current cannot request access', async () => {
    const other = await login(FX.users.studentB.email);
    await rows(sql`UPDATE teams SET cycle_id = ${cycle2} WHERE id = ${FX.teamB}`);
    const res = await mutate('/api/edit-access-requests', other, 'POST', { reason: 'Not needed really' });
    expect(res.status).toBe(409);
    expect((await body(res)).code).toBe('CYCLE_NOT_READ_ONLY');
  });
});

describe('faculty and past cycles', () => {
  it('faculty see the current cycle by default and past teams with scope=past', async () => {
    const now = await body(await call('/api/teams', as(faculty)));
    expect(now.teams.map((t: { id: string }) => t.id)).not.toContain(FX.teamA);
    const past = await body(await call('/api/teams?scope=past', as(faculty)));
    expect(past.teams.map((t: { id: string }) => t.id)).toContain(FX.teamA);
  });

  it('a team in a draft (future) cycle is not listed as past', async () => {
    const draft = await adminCreateCycle(admin, 'Future draft');
    expect(await status(draft)).toBe('DRAFT');
    await rows(sql`UPDATE teams SET cycle_id = ${draft} WHERE id = ${FX.teamB}`);
    const past = await body(await call('/api/teams?scope=past', as(faculty)));
    const ids = past.teams.map((t: { id: string }) => t.id);
    expect(ids).toContain(FX.teamA);
    expect(ids).not.toContain(FX.teamB);
  });

  it('faculty cannot review updates of a past-cycle team', async () => {
    const res = await mutate(`/api/weekly-updates/${FX.updateA}/review`, faculty, 'POST', { status: 'REVIEWED', remarks: 'ok' });
    expect([403, 409]).toContain(res.status);
  });
});

describe('edit-access listing, concurrency and notifications', () => {
  it('lists decided requests before applying the page limit and pages with a cursor', async () => {
    const studentId = (await rows<{ id: string }>(sql`SELECT id FROM users WHERE email = ${FX.users.studentA.email}`))[0]!.id;
    await rows(sql`DELETE FROM edit_access_requests`);
    await rows(sql`INSERT INTO edit_access_requests (user_id, cycle_id, reason, status, decided_at, created_at)
      SELECT ${studentId}, ${FX.cycle}, 'old decided ' || g, 'REJECTED', now(), now() - (g || ' minutes')::interval FROM generate_series(100, 160) g`);
    await rows(sql`INSERT INTO edit_access_requests (user_id, cycle_id, reason, status) VALUES (${studentId}, ${FX.cycle}, 'newest pending one', 'PENDING')`);
    const first = await body(await call('/api/admin/edit-access-requests?status=DECIDED', as(admin)));
    expect(first.requests).toHaveLength(50);
    expect(first.requests.every((r: { status: string }) => r.status !== 'PENDING')).toBe(true);
    expect(first.nextCursor).toBeTruthy();
    expect(first.pendingCount).toBe(1);
    const second = await body(await call(`/api/admin/edit-access-requests?status=DECIDED&before=${encodeURIComponent(first.nextCursor)}`, as(admin)));
    expect(second.requests).toHaveLength(11);
    expect(second.nextCursor).toBeNull();
    await rows(sql`DELETE FROM edit_access_requests`);
  });

  it('simultaneous switches to different cycles leave exactly one current cycle', async () => {
    const [a, b] = [await adminCreateCycle(admin, 'Race A'), await adminCreateCycle(admin, 'Race B')];
    const results = await Promise.all([mutate(`/api/cycles/${a}/activate`, admin, 'POST'), mutate(`/api/cycles/${b}/activate`, admin, 'POST')]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await rows(sql`SELECT 1 FROM service_learning_cycles WHERE status = 'ACTIVE'`)).toHaveLength(1);
  });

  it('a student removed from their team after asking still hears the decision', async () => {
    await rows(sql`UPDATE teams SET cycle_id = ${FX.cycle} WHERE id = ${FX.teamA}`);
    const id = (await body(await mutate('/api/edit-access-requests', student, 'POST', { reason: 'Removed afterwards' }))).request.id as string;
    await rows(sql`DELETE FROM team_members WHERE team_id = ${FX.teamA}`);
    expect((await mutate(`/api/admin/edit-access-requests/${id}/reject`, admin, 'POST')).status).toBe(200);
    expect(await rows(sql`SELECT 1 FROM notifications WHERE type = 'EDIT_ACCESS_REJECTED' AND entity_id = ${id}`)).toHaveLength(1);
  });
});
