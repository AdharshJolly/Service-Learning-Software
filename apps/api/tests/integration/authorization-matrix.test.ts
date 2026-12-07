import { describe, it, expect, beforeAll } from 'vitest';
import { resetAndSeed, FX } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';

/**
 * Role gate for every protected endpoint. Allowed roles are sent a deliberately invalid body so a
 * pass through the gate shows up as 400/404/409 (never a mutation); everyone else must get 403,
 * and anonymous callers 401. Resource-relationship rules (ownership, assignment) are exercised in
 * rbac-ownership.test.ts and project-workflow.test.ts.
 */
type Role = 'ADMIN' | 'FACULTY' | 'STUDENT';
interface Route { method: 'GET' | 'POST' | 'PATCH'; path: string; allowed: Role[]; body?: unknown }
/** Resource routes probed with a nonexistent id: non-admins get the uniform 403 (existence is not revealed). */
const isResourceProbe = (r: Route) => r.path.includes(MISSING);

const ALL: Role[] = ['ADMIN', 'FACULTY', 'STUDENT'];
const MISSING = '00000000-0000-4000-8000-0000000eeeee';

const ROUTES: Route[] = [
  { method: 'GET', path: '/api/me', allowed: ALL },
  { method: 'GET', path: '/api/cycles', allowed: ALL },
  { method: 'POST', path: '/api/cycles', allowed: ['ADMIN'], body: {} },
  { method: 'GET', path: '/api/teams', allowed: ALL },
  { method: 'POST', path: '/api/teams', allowed: ['ADMIN'], body: {} },
  { method: 'PATCH', path: `/api/teams/${MISSING}`, allowed: ['ADMIN'], body: {} },
  { method: 'GET', path: `/api/teams/${MISSING}`, allowed: ALL },
  { method: 'GET', path: `/api/teams/${MISSING}/weekly-updates`, allowed: ALL },
  { method: 'POST', path: '/api/projects', allowed: ['STUDENT'], body: {} },
  { method: 'PATCH', path: `/api/projects/${MISSING}`, allowed: ['STUDENT'], body: {} },
  { method: 'PATCH', path: `/api/projects/${MISSING}/status`, allowed: ALL, body: { status: 'APPROVED' } },
  { method: 'GET', path: '/api/students', allowed: ['ADMIN'] },
  { method: 'GET', path: '/api/faculty', allowed: ['ADMIN'] },
  { method: 'POST', path: '/api/weekly-updates', allowed: ['STUDENT'], body: {} },
  { method: 'POST', path: `/api/weekly-updates/${MISSING}/review`, allowed: ['FACULTY'], body: {} },
];

const sessions = {} as Record<Role, Session>;
beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  sessions.ADMIN = await login(FX.users.admin.email);
  sessions.FACULTY = await login(FX.users.faculty1.email);
  sessions.STUDENT = await login(FX.users.studentA.email);
});

describe('every protected route', () => {
  for (const r of ROUTES) {
    it(`${r.method} ${r.path.replace(MISSING, ':id')} requires authentication`, async () => {
      const res = await call(r.path, { method: r.method, body: r.body });
      expect(res.status).toBe(401);
    });

    for (const role of ALL) {
      const allowed = r.allowed.includes(role);
      it(`${r.method} ${r.path.replace(MISSING, ':id')} as ${role}: ${allowed ? 'passes the role gate' : '403'}`, async () => {
        const res = r.method === 'GET'
          ? await call(r.path, { session: sessions[role] })
          : await mutate(r.path, sessions[role], r.method, r.body);
        if (allowed && isResourceProbe(r) && role !== 'ADMIN' && r.method !== 'POST') {
          expect(res.status).toBe(403); // passed the role gate, then relationship check: missing == unrelated
          expect(((await res.json()) as { code: string }).code).toBe('FORBIDDEN');
        } else if (allowed) expect([401, 403]).not.toContain(res.status);
        else expect(res.status).toBe(403);
      });
    }
  }
});

describe('other server-side authorization findings fixed in Milestone D', () => {
  it('faculty cannot enumerate every student (list is admin-only)', async () => {
    expect((await call('/api/students', { session: sessions.FACULTY })).status).toBe(403);
  });

  it('a faculty member learns nothing about weekly updates of teams they do not oversee', async () => {
    const unrelated = await mutate(`/api/weekly-updates/${FX.updateB}/review`, sessions.FACULTY, 'POST', { remarks: 'x', status: 'REVIEWED' });
    const missing = await mutate(`/api/weekly-updates/${MISSING}/review`, sessions.FACULTY, 'POST', { remarks: 'x', status: 'REVIEWED' });
    expect(unrelated.status).toBe(403);
    expect(missing.status).toBe(403); // identical to the unrelated case: no existence/status oracle
    expect(await unrelated.json()).toEqual(await missing.json());
  });

  it('two simultaneous reviews of one update: exactly one succeeds', async () => {
    const results = await Promise.all([
      mutate(`/api/weekly-updates/${FX.updateA}/review`, sessions.FACULTY, 'POST', { remarks: 'one', status: 'REVIEWED' }),
      mutate(`/api/weekly-updates/${FX.updateA}/review`, sessions.FACULTY, 'POST', { remarks: 'two', status: 'NEEDS_REVISION' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('students cannot pass another user id or team id to act on someone else (session identity only)', async () => {
    // No endpoint accepts a userId; the team in the body must be one the session user belongs to.
    const res = await mutate('/api/weekly-updates', sessions.STUDENT, 'POST', {
      teamId: FX.teamB, weekNumber: 1, summary: 's', workCompleted: 'w', nextSteps: 'n', action: 'SUBMIT', userId: FX.users.studentB.id,
    });
    expect(res.status).toBe(403);
  });
});

describe('team integrity (admin)', () => {
  it('rejects unknown student roll numbers instead of silently ignoring them', async () => {
    const res = await mutate('/api/teams', sessions.ADMIN, 'POST', { name: 'Ghosts', cycleId: FX.cycle, studentRollNumbers: ['T-STU-SPARE', 'NOPE-1'] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe('UNKNOWN_STUDENTS');
    const teams = (await (await call('/api/teams', { session: sessions.ADMIN })).json()) as { teams: { name: string }[] };
    expect(teams.teams.map((t) => t.name)).not.toContain('Ghosts'); // whole request rolled back
  });

  it('PATCH without facultyId keeps the assignment; null clears it', async () => {
    const detail = async () => (await (await call(`/api/teams/${FX.teamA}`, { session: sessions.ADMIN })).json()) as { faculty: unknown[] };
    expect((await mutate(`/api/teams/${FX.teamA}`, sessions.ADMIN, 'PATCH', { name: 'Team A', cycleId: FX.cycle })).status).toBe(200);
    expect((await detail()).faculty).toHaveLength(1);
    expect((await mutate(`/api/teams/${FX.teamA}`, sessions.ADMIN, 'PATCH', { name: 'Team A', cycleId: FX.cycle, facultyId: null })).status).toBe(200);
    expect((await detail()).faculty).toHaveLength(0);
  });

  it('team detail carries its fill and the student list carries each team', async () => {
    const detail = (await (await call(`/api/teams/${FX.teamA}`, { session: sessions.ADMIN })).json()) as { members: unknown[]; fill: { size: number; max: number } };
    expect(detail.fill.size).toBe(detail.members.length);
    expect(detail.fill.max).toBeGreaterThan(0);
    const { students } = (await (await call('/api/students', { session: sessions.ADMIN })).json()) as { students: { rollNumber: string; teamId: string | null }[] };
    expect(students.find((s) => s.rollNumber === 'T-STU-A')?.teamId).toBe(FX.teamA);
    expect(students.find((s) => s.rollNumber === 'T-STU-SPARE')?.teamId).toBeNull();
  });

  it('a student cannot be placed on two teams', async () => {
    const res = await mutate('/api/teams', sessions.ADMIN, 'POST', { name: 'Dup', cycleId: FX.cycle, studentRollNumbers: ['T-STU-A'] });
    expect(res.status).toBe(409);
  });
});

describe('validation at the boundary', () => {
  it('rejects malformed dates and inverted ranges with 400 rather than a database error', async () => {
    const base = { name: 'C', academicYear: '2026', department: 'CS' };
    expect((await mutate('/api/cycles', sessions.ADMIN, 'POST', { ...base, startDate: 'garbage', endDate: '2026-12-01' })).status).toBe(400);
    expect((await mutate('/api/cycles', sessions.ADMIN, 'POST', { ...base, startDate: '2026-12-01', endDate: '2026-01-01' })).status).toBe(400);
    expect((await mutate('/api/cycles', sessions.ADMIN, 'POST', { ...base, startDate: '2026-01-01', endDate: '2026-12-01' })).status).toBe(200);
  });

  it('bounds free-text fields', async () => {
    const res = await mutate('/api/weekly-updates', sessions.STUDENT, 'POST', {
      teamId: FX.teamA, weekNumber: 1, summary: 'x'.repeat(5001), workCompleted: 'w', nextSteps: 'n', action: 'DRAFT',
    });
    expect(res.status).toBe(400);
  });
});
