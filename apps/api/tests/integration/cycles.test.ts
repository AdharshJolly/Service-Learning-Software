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
    expect((await trySave()).status).not.toBe(403);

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

  it('faculty cannot review updates of a past-cycle team', async () => {
    const res = await mutate(`/api/weekly-updates/${FX.updateA}/review`, faculty, 'POST', { status: 'REVIEWED', remarks: 'ok' });
    expect([403, 409]).toContain(res.status);
  });
});
