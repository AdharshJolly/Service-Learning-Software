import { describe, it, expect, beforeAll } from 'vitest';
import { resetAndSeed, FX } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';

let admin: Session, faculty1: Session, faculty2: Session, studentA: Session, studentB: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [admin, faculty1, faculty2, studentA, studentB] = await Promise.all([
    login(FX.users.admin.email),
    login(FX.users.faculty1.email),
    login(FX.users.faculty2.email),
    login(FX.users.studentA.email),
    login(FX.users.studentB.email),
  ]);
});

const get = (path: string, s: Session) => call(path, { session: s });

describe('students', () => {
  it('can read their own team', async () => {
    expect((await get(`/api/teams/${FX.teamA}`, studentA)).status).toBe(200);
    expect((await get(`/api/teams/${FX.teamA}/weekly-updates`, studentA)).status).toBe(200);
  });

  it('cannot read another team (IDOR on /teams/:id and weekly updates)', async () => {
    expect((await get(`/api/teams/${FX.teamB}`, studentA)).status).toBe(403);
    expect((await get(`/api/teams/${FX.teamB}/weekly-updates`, studentA)).status).toBe(403);
    expect((await get(`/api/teams/${FX.teamA}`, studentB)).status).toBe(403);
  });

  it('only list their own team', async () => {
    const body = (await (await get('/api/teams', studentA)).json()) as { teams: { id: string }[] };
    expect(body.teams.map((t) => t.id)).toEqual([FX.teamA]);
  });

  it('cannot submit weekly updates for another team', async () => {
    const res = await mutate('/api/weekly-updates', studentA, 'POST', {
      teamId: FX.teamB, reportingPeriodId: FX.period, summary: 's', workCompleted: 'w', nextSteps: 'n', action: 'DRAFT',
    });
    expect(res.status).toBe(403);
  });

  it('cannot create a project for, or edit the project of, another team', async () => {
    expect((await mutate('/api/projects', studentA, 'POST', { teamId: FX.teamB, title: 't', description: 'd' })).status).toBe(403);
    expect((await mutate(`/api/projects/${FX.projectB}`, studentA, 'PATCH', { title: 'hijack' })).status).toBe(403);
  });

  it('cannot reset an approved project of their own team back to PROPOSED', async () => {
    const res = await mutate(`/api/projects/${FX.projectA}`, studentA, 'PATCH', { title: 'sneaky edit' });
    expect(res.status).toBe(409);
  });

  it('cannot use faculty/admin endpoints', async () => {
    expect((await mutate(`/api/weekly-updates/${FX.updateA}/review`, studentA, 'POST', { remarks: 'ok', status: 'REVIEWED' })).status).toBe(403);
    expect((await mutate(`/api/projects/${FX.projectA}/status`, studentA, 'PATCH', { status: 'COMPLETED' })).status).toBe(403);
    expect((await mutate('/api/teams', studentA, 'POST', { name: 'x', cycleId: FX.cycle })).status).toBe(403);
    expect((await get('/api/faculty', studentA)).status).toBe(403);
    expect((await get('/api/students', studentA)).status).toBe(403);
  });
});

describe('faculty', () => {
  it('can access assigned teams', async () => {
    expect((await get(`/api/teams/${FX.teamA}`, faculty1)).status).toBe(200);
    expect((await get(`/api/teams/${FX.teamA}/weekly-updates`, faculty1)).status).toBe(200);
    const body = (await (await get('/api/teams', faculty1)).json()) as { teams: { id: string }[] };
    expect(body.teams.map((t) => t.id)).toEqual([FX.teamA]);
  });

  it('cannot access unrelated teams', async () => {
    expect((await get(`/api/teams/${FX.teamB}`, faculty1)).status).toBe(403);
    expect((await get(`/api/teams/${FX.teamB}/weekly-updates`, faculty1)).status).toBe(403);
  });

  it('cannot review or change status for unassigned teams', async () => {
    expect((await mutate(`/api/weekly-updates/${FX.updateB}/review`, faculty1, 'POST', { remarks: 'nope', status: 'REVIEWED' })).status).toBe(403);
    expect((await mutate(`/api/projects/${FX.projectB}/status`, faculty1, 'PATCH', { status: 'COMPLETED' })).status).toBe(403);
  });

  it('can review an assigned team\'s update', async () => {
    const res = await mutate(`/api/weekly-updates/${FX.updateB}/review`, faculty2, 'POST', { remarks: 'good work', status: 'REVIEWED' });
    expect(res.status).toBe(200);
    // a second review of the now-REVIEWED update is a workflow-state conflict (was 400 before the Milestone D error model)
    expect((await mutate(`/api/weekly-updates/${FX.updateB}/review`, faculty2, 'POST', { remarks: 'again', status: 'REVIEWED' })).status).toBe(409);
  });

  it('cannot use admin-only endpoints', async () => {
    expect((await get('/api/faculty', faculty1)).status).toBe(403);
    expect((await mutate('/api/teams', faculty1, 'POST', { name: 'x', cycleId: FX.cycle })).status).toBe(403);
  });
});

describe('admin', () => {
  it('can access everything it should', async () => {
    expect((await get(`/api/teams/${FX.teamA}`, admin)).status).toBe(200);
    expect((await get(`/api/teams/${FX.teamB}`, admin)).status).toBe(200);
    expect((await get('/api/faculty', admin)).status).toBe(200);
    expect((await get('/api/students', admin)).status).toBe(200);
    const body = (await (await get('/api/teams', admin)).json()) as { teams: unknown[] };
    expect(body.teams).toHaveLength(2);
  });
});

describe('error handling', () => {
  it('maps business conflicts to 409 with a safe message', async () => {
    const res = await mutate('/api/teams', admin, 'POST', { name: 'Dup', cycleId: FX.cycle, studentRollNumbers: ['T-STU-A'] });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/already assigned/);
  });

  it('does not leak SQL/internal details for database errors', async () => {
    const res = await mutate('/api/teams', admin, 'POST', { name: 'Orphan', cycleId: '00000000-0000-4000-8000-0000000fffff' });
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).not.toMatch(/insert|violates|constraint|foreign key|teams_|postgres/i);
  });

  it('returns 404 for a missing team update', async () => {
    const res = await mutate('/api/teams/00000000-0000-4000-8000-0000000fffff', admin, 'PATCH', { name: 'x', cycleId: FX.cycle });
    expect(res.status).toBe(404);
  });

  it('returns a generic 400 for malformed identifiers instead of a database error', async () => {
    const res = await get('/api/teams/not-a-uuid', admin);
    expect(res.status).toBe(400);
    expect(await res.text()).not.toMatch(/uuid|syntax|invalid input/i);
  });
});
