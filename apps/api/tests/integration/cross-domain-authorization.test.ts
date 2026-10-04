import { describe, it, expect, beforeAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';
import { adminCreateCycle, adminCreatePeriod, rows, weeklyBody } from '../support/domain';

let admin: Session, faculty1: Session, faculty2: Session, studentA: Session, studentB: Session;
let cycleB: string, periodB: string;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [admin, faculty1, faculty2, studentA, studentB] = await Promise.all([
    login(FX.users.admin.email), login(FX.users.faculty1.email), login(FX.users.faculty2.email),
    login(FX.users.studentA.email), login(FX.users.studentB.email),
  ]);
  cycleB = await adminCreateCycle(admin, 'Cycle B');
  periodB = await adminCreatePeriod(admin, cycleB, 'Week 1');
});

const weeklyCount = async () => (await rows<{ n: number }>(sql`SELECT count(*)::int n FROM weekly_updates`))[0]!.n;

describe('mismatched resource identifiers (IDOR)', () => {
  it('Team A + Period B: refused, nothing written', async () => {
    const before = await weeklyCount();
    expect((await mutate('/api/weekly-updates', studentA, 'POST', weeklyBody(FX.teamA, periodB, 'SUBMIT'))).status).toBe(400);
    expect(await weeklyCount()).toBe(before);
  });

  it('Student A + Team B: refused for every team-scoped mutation and read', async () => {
    expect((await mutate('/api/weekly-updates', studentA, 'POST', weeklyBody(FX.teamB, FX.period, 'DRAFT'))).status).toBe(403);
    expect((await mutate('/api/projects', studentA, 'POST', { teamId: FX.teamB, title: 't', description: 'd' })).status).toBe(403);
    expect((await call(`/api/teams/${FX.teamB}`, { session: studentA })).status).toBe(403);
    expect((await call(`/api/teams/${FX.teamB}/weekly-updates`, { session: studentA })).status).toBe(403);
  });

  it('Project A + Team B student: cannot transition or edit', async () => {
    expect((await mutate(`/api/projects/${FX.projectA}/status`, studentB, 'PATCH', { status: 'IN_PROGRESS' })).status).toBe(403);
    expect((await mutate(`/api/projects/${FX.projectA}`, studentB, 'PATCH', { title: 'x' })).status).toBe(403);
  });

  it('Weekly Update B + Faculty assigned to Team A: cannot review', async () => {
    expect((await mutate(`/api/weekly-updates/${FX.updateB}/review`, faculty1, 'POST', { remarks: 'x', status: 'REVIEWED' })).status).toBe(403);
    expect((await mutate(`/api/weekly-updates/${FX.updateA}/review`, faculty2, 'POST', { remarks: 'x', status: 'REVIEWED' })).status).toBe(403);
    const states = await rows<{ status: string }>(sql`SELECT status FROM weekly_updates WHERE id IN (${FX.updateA}, ${FX.updateB})`);
    expect(states.every((s) => s.status === 'SUBMITTED')).toBe(true);
  });

  it('a client-supplied id inside the body cannot re-target an existing update', async () => {
    // The (team, period) pair is the key; extra identifiers are ignored and the server derives everything else.
    const res = await mutate('/api/weekly-updates', studentA, 'POST', { ...weeklyBody(FX.teamA, FX.period, 'DRAFT'), id: FX.updateB, submittedById: 'x' });
    expect([200, 409]).toContain(res.status);
    const b = await rows<{ summary: string }>(sql`SELECT summary FROM weekly_updates WHERE id = ${FX.updateB}`);
    expect(b[0]!.summary).toBe('B summary');
  });

  it('a student cannot make themselves a team member by writing for a team (no implicit membership)', async () => {
    const before = await rows<{ n: number }>(sql`SELECT count(*)::int n FROM team_members`);
    await mutate('/api/weekly-updates', studentA, 'POST', weeklyBody(FX.teamB, FX.period, 'DRAFT'));
    expect((await rows<{ n: number }>(sql`SELECT count(*)::int n FROM team_members`))[0]).toEqual(before[0]);
  });

  it('only admins can change team/cycle/account structure', async () => {
    for (const s of [studentA, faculty1]) {
      expect((await mutate(`/api/teams/${FX.teamA}`, s, 'PATCH', { name: 'x', cycleId: cycleB })).status).toBe(403);
      expect((await mutate('/api/reporting-periods', s, 'POST', { cycleId: FX.cycle, weekNumber: 'x', startDate: '2026-01-01', endDate: '2026-01-02' })).status).toBe(403);
      expect((await mutate(`/api/users/${FX.users.admin.id}/status`, s, 'PATCH', { status: 'INACTIVE' })).status).toBe(403);
    }
  });

  it('collection endpoints do not leak the unrelated cycle to students or faculty', async () => {
    for (const s of [studentA, studentB, faculty1, faculty2]) {
      const cycles = ((await (await call('/api/cycles', { session: s })).json()) as { cycles: { id: string }[] }).cycles.map((c) => c.id);
      const periods = ((await (await call('/api/reporting-periods', { session: s })).json()) as { periods: { id: string }[] }).periods.map((p) => p.id);
      expect(cycles).not.toContain(cycleB);
      expect(periods).not.toContain(periodB);
    }
  });
});
