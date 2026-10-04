import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { resetAndSeed, FX, setProjectStatus, getProject, getHistory, removeProject } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';

type Status = 'PROPOSED' | 'APPROVED' | 'IN_PROGRESS' | 'COMPLETED' | 'REJECTED';
const STATUSES: Status[] = ['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'];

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

beforeEach(async () => {
  await setProjectStatus(FX.projectA, 'APPROVED');
  await setProjectStatus(FX.projectB, 'APPROVED');
});

const transition = (s: Session, projectId: string, status: Status, feedback?: string) =>
  mutate(`/api/projects/${projectId}/status`, s, 'PATCH', feedback === undefined ? { status } : { status, feedback });
const json = async (res: Response) => (await res.json()) as any;

/**
 * Independent statement of the intended workflow (not derived from the implementation):
 *   PROPOSED -> APPROVED | REJECTED   by faculty (assigned) / admin; REJECTED needs a comment
 *   APPROVED -> IN_PROGRESS -> COMPLETED   by faculty (assigned) / admin
 *   REJECTED -> PROPOSED   by a student of the team
 */
const VALID: Record<string, Status[]> = {
  PROPOSED: ['APPROVED', 'REJECTED'],
  APPROVED: ['IN_PROGRESS'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  REJECTED: ['PROPOSED'],
};
const ROLE_CAN_TARGET: Record<'student' | 'faculty' | 'admin', Status[]> = {
  student: ['PROPOSED'],
  faculty: ['APPROVED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED'],
  admin: ['APPROVED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED'],
};

describe('transition matrix: every (state, target) pair for every authorised-relationship actor', () => {
  const actors = [
    { name: 'student' as const, session: () => studentA, project: FX.projectA },
    { name: 'faculty' as const, session: () => faculty1, project: FX.projectA },
    { name: 'admin' as const, session: () => admin, project: FX.projectA },
  ];

  for (const actor of actors) {
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        const expected = !ROLE_CAN_TARGET[actor.name].includes(to) ? 403 : VALID[from]!.includes(to) ? 200 : 409;
        it(`${actor.name}: ${from} -> ${to} => ${expected}`, async () => {
          await setProjectStatus(actor.project, from);
          const res = await transition(actor.session(), actor.project, to, 'a comment');
          expect(res.status).toBe(expected);
          const after = await getProject(actor.project);
          expect(after.status).toBe(expected === 200 ? to : from); // failed requests never change state
          const history = await getHistory(actor.project);
          expect(history).toHaveLength(expected === 200 ? 1 : 0); // and never leave a trace row
          if (expected === 409) expect((await json(res)).code).toBe('INVALID_PROJECT_TRANSITION');
        });
      }
    }
  }
});

describe('transition rules', () => {
  it('records actor, previous state, new state and comment for a successful transition', async () => {
    await setProjectStatus(FX.projectA, 'PROPOSED');
    expect((await transition(faculty1, FX.projectA, 'REJECTED', 'Needs a clearer scope')).status).toBe(200);
    expect((await transition(studentA, FX.projectA, 'PROPOSED')).status).toBe(200);
    expect(await getHistory(FX.projectA)).toEqual([
      { from_status: 'PROPOSED', to_status: 'REJECTED', actor_user_id: FX.users.faculty1.id, comment: 'Needs a clearer scope' },
      { from_status: 'REJECTED', to_status: 'PROPOSED', actor_user_id: FX.users.studentA.id, comment: null },
    ]);
    expect((await getProject(FX.projectA)).feedback).toBe('Needs a clearer scope');
  });

  it('requires a comment to reject', async () => {
    await setProjectStatus(FX.projectA, 'PROPOSED');
    for (const feedback of [undefined, '', '   ']) {
      const res = await transition(faculty1, FX.projectA, 'REJECTED', feedback);
      expect(res.status).toBe(400);
      expect((await json(res)).code).toBe('COMMENT_REQUIRED');
    }
    expect((await getProject(FX.projectA)).status).toBe('PROPOSED');
  });

  it('walks the full happy path PROPOSED -> APPROVED -> IN_PROGRESS -> COMPLETED and then locks', async () => {
    await setProjectStatus(FX.projectA, 'PROPOSED');
    for (const to of ['APPROVED', 'IN_PROGRESS', 'COMPLETED'] as Status[]) {
      expect((await transition(faculty1, FX.projectA, to)).status).toBe(200);
    }
    for (const to of STATUSES) {
      expect([403, 409]).toContain((await transition(faculty1, FX.projectA, to, 'x')).status);
      expect([403, 409]).toContain((await transition(admin, FX.projectA, to, 'x')).status);
    }
    expect((await getProject(FX.projectA)).status).toBe('COMPLETED');
    expect(await getHistory(FX.projectA)).toHaveLength(3);
  });

  it('rejects unknown statuses and unexpected fields', async () => {
    expect((await mutate(`/api/projects/${FX.projectA}/status`, faculty1, 'PATCH', { status: 'DONE' })).status).toBe(400);
    expect((await mutate(`/api/projects/${FX.projectA}/status`, faculty1, 'PATCH', { status: 'IN_PROGRESS', teamId: FX.teamB })).status).toBe(400);
    expect((await mutate(`/api/projects/${FX.projectA}/status`, faculty1, 'PATCH', {})).status).toBe(400);
  });

  it('a same-state request is a conflict, not a no-op success', async () => {
    expect((await transition(faculty1, FX.projectA, 'APPROVED', 'again')).status).toBe(409);
  });
});

describe('who may transition (resource relationship)', () => {
  it('unrelated faculty cannot transition (assigned to a different team)', async () => {
    await setProjectStatus(FX.projectA, 'PROPOSED');
    for (const to of STATUSES) expect((await transition(faculty2, FX.projectA, to, 'x')).status).toBe(403);
    expect((await getProject(FX.projectA)).status).toBe('PROPOSED');
  });

  it('a student of another team cannot resubmit or move anything', async () => {
    await setProjectStatus(FX.projectA, 'REJECTED');
    for (const to of STATUSES) expect((await transition(studentB, FX.projectA, to, 'x')).status).toBe(403);
    expect((await getProject(FX.projectA)).status).toBe('REJECTED');
  });

  it('a student can never approve, start or complete their own project', async () => {
    await setProjectStatus(FX.projectA, 'PROPOSED');
    for (const to of ['APPROVED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'] as Status[]) {
      expect((await transition(studentA, FX.projectA, to, 'x')).status).toBe(403);
    }
    expect((await getProject(FX.projectA)).status).toBe('PROPOSED');
  });

  it('faculty cannot resubmit on behalf of the team, even when assigned', async () => {
    await setProjectStatus(FX.projectA, 'REJECTED');
    expect((await transition(faculty1, FX.projectA, 'PROPOSED')).status).toBe(403);
  });

  it('admin follows the same state machine (no override) but needs no assignment', async () => {
    await setProjectStatus(FX.projectB, 'PROPOSED');
    expect((await transition(admin, FX.projectB, 'COMPLETED')).status).toBe(409); // cannot skip states
    expect((await transition(admin, FX.projectB, 'APPROVED')).status).toBe(200);
    expect((await transition(admin, FX.projectB, 'PROPOSED')).status).toBe(403); // cannot move backward / impersonate student
  });

  it('does not reveal whether a project id exists to non-admins; admins get a real 404', async () => {
    const missing = '00000000-0000-4000-8000-0000000eeeee';
    expect((await transition(studentA, missing, 'PROPOSED')).status).toBe(403);
    expect((await transition(faculty1, missing, 'APPROVED')).status).toBe(403);
    expect((await mutate(`/api/projects/${missing}`, studentA, 'PATCH', { title: 'x' })).status).toBe(403);
    const adminRes = await transition(admin, missing, 'APPROVED');
    expect(adminRes.status).toBe(404);
    expect((await json(adminRes)).code).toBe('NOT_FOUND');
  });

  it('returns 400 (not a database error) for a malformed project id', async () => {
    const res = await transition(admin, 'not-a-uuid', 'APPROVED');
    expect(res.status).toBe(400);
    expect(await res.text()).not.toMatch(/uuid|syntax|invalid input/i);
  });
});

describe('project metadata (PATCH /api/projects/:id) is not a workflow endpoint', () => {
  it('lets the team edit only while REJECTED, and never changes status', async () => {
    await setProjectStatus(FX.projectA, 'REJECTED');
    const res = await mutate(`/api/projects/${FX.projectA}`, studentA, 'PATCH', { title: 'Better title', description: 'Better description' });
    expect(res.status).toBe(200);
    const after = await getProject(FX.projectA);
    expect(after.status).toBe('REJECTED');
    expect(after.title).toBe('Better title');
    expect(await getHistory(FX.projectA)).toHaveLength(0);
  });

  for (const status of ['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED'] as Status[]) {
    it(`refuses edits while ${status} (409) and leaves the row untouched`, async () => {
      await setProjectStatus(FX.projectA, status);
      const res = await mutate(`/api/projects/${FX.projectA}`, studentA, 'PATCH', { title: 'sneaky' });
      expect(res.status).toBe(409);
      expect((await json(res)).code).toBe('PROJECT_NOT_EDITABLE');
      const after = await getProject(FX.projectA);
      expect(after.status).toBe(status);
      expect(after.title).toBe('Project A');
    });
  }

  it('cannot smuggle status or ownership fields (strict body), even while REJECTED', async () => {
    await setProjectStatus(FX.projectA, 'REJECTED');
    for (const body of [{ status: 'APPROVED' }, { title: 'ok', status: 'PROPOSED' }, { teamId: FX.teamB }, { feedback: 'x' }]) {
      expect((await mutate(`/api/projects/${FX.projectA}`, studentA, 'PATCH', body)).status).toBe(400);
    }
    expect((await getProject(FX.projectA)).status).toBe('REJECTED');
  });

  it('is denied to faculty and admin (team members only) and to other teams', async () => {
    await setProjectStatus(FX.projectA, 'REJECTED');
    expect((await mutate(`/api/projects/${FX.projectA}`, faculty1, 'PATCH', { title: 'x' })).status).toBe(403);
    expect((await mutate(`/api/projects/${FX.projectA}`, admin, 'PATCH', { title: 'x' })).status).toBe(403);
    expect((await mutate(`/api/projects/${FX.projectA}`, studentB, 'PATCH', { title: 'x' })).status).toBe(403);
  });

  it('validates lengths and blank values', async () => {
    await setProjectStatus(FX.projectA, 'REJECTED');
    expect((await mutate(`/api/projects/${FX.projectA}`, studentA, 'PATCH', { title: 'x'.repeat(256) })).status).toBe(400);
    expect((await mutate(`/api/projects/${FX.projectA}`, studentA, 'PATCH', { title: '   ' })).status).toBe(400);
  });
});

describe('project creation', () => {
  it('a team member creates a PROPOSED project owned by their own team, with a history row', async () => {
    await removeProject(FX.projectB);
    const res = await mutate('/api/projects', studentB, 'POST', { teamId: FX.teamB, title: 'New idea', description: 'Details' });
    expect(res.status).toBe(200);
    const { project } = await json(res);
    expect(project.status).toBe('PROPOSED');
    expect(project.teamId).toBe(FX.teamB);
    expect(await getHistory(project.id)).toEqual([
      { from_status: null, to_status: 'PROPOSED', actor_user_id: FX.users.studentB.id, comment: null },
    ]);
  });

  it('cannot choose the initial status (strict body)', async () => {
    await removeProject(FX.projectB);
    expect((await mutate('/api/projects', studentB, 'POST', { teamId: FX.teamB, title: 't', description: 'd', status: 'APPROVED' })).status).toBe(400);
  });

  it('cannot create for another team, and only students may create', async () => {
    await removeProject(FX.projectB);
    expect((await mutate('/api/projects', studentA, 'POST', { teamId: FX.teamB, title: 't', description: 'd' })).status).toBe(403);
    expect((await mutate('/api/projects', faculty2, 'POST', { teamId: FX.teamB, title: 't', description: 'd' })).status).toBe(403);
    expect((await mutate('/api/projects', admin, 'POST', { teamId: FX.teamB, title: 't', description: 'd' })).status).toBe(403);
  });

  it('a team has at most one project (409), and over-long titles are a 400, not a 500', async () => {
    const dup = await mutate('/api/projects', studentA, 'POST', { teamId: FX.teamA, title: 'again', description: 'd' });
    expect(dup.status).toBe(409);
    expect((await mutate('/api/projects', studentA, 'POST', { teamId: FX.teamA, title: 'x'.repeat(300), description: 'd' })).status).toBe(400);
  });
});

describe('concurrency: stale state can never be overwritten', () => {
  it('two incompatible transitions from PROPOSED: exactly one wins, final state matches the winner', async () => {
    for (let round = 0; round < 12; round++) {
      await setProjectStatus(FX.projectA, 'PROPOSED');
      const [approve, reject] = await Promise.all([
        transition(faculty1, FX.projectA, 'APPROVED'),
        transition(admin, FX.projectA, 'REJECTED', 'not good enough'),
      ]);
      const statuses = [approve.status, reject.status].sort();
      expect(statuses).toEqual([200, 409]);
      const winner: Status = approve.status === 200 ? 'APPROVED' : 'REJECTED';
      expect((await getProject(FX.projectA)).status).toBe(winner);
      const history = await getHistory(FX.projectA);
      expect(history).toHaveLength(1);
      expect(history[0]!.to_status).toBe(winner);
    }
  });

  it('many identical simultaneous requests: one success, the rest conflicts, one history row', async () => {
    await setProjectStatus(FX.projectA, 'APPROVED');
    const results = await Promise.all(Array.from({ length: 8 }, () => transition(faculty1, FX.projectA, 'IN_PROGRESS')));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(7);
    expect(await getHistory(FX.projectA)).toHaveLength(1);
  });

  it('an edit racing a resubmission cannot land on the wrong state', async () => {
    await setProjectStatus(FX.projectA, 'REJECTED');
    const [edit, resubmit] = await Promise.all([
      mutate(`/api/projects/${FX.projectA}`, studentA, 'PATCH', { title: 'edited' }),
      transition(studentA, FX.projectA, 'PROPOSED'),
    ]);
    expect(resubmit.status).toBe(200);
    expect([200, 409]).toContain(edit.status);
    expect((await getProject(FX.projectA)).status).toBe('PROPOSED');
  });
});

describe('error model', () => {
  it('uses stable codes for each failure class', async () => {
    const anon = await call(`/api/projects/${FX.projectA}/status`, { method: 'PATCH', body: { status: 'APPROVED' } });
    expect(anon.status).toBe(401);
    expect((await json(anon)).code).toBe('UNAUTHENTICATED');

    const forbidden = await transition(studentA, FX.projectA, 'COMPLETED');
    expect(forbidden.status).toBe(403);
    expect((await json(forbidden)).code).toBe('TRANSITION_FORBIDDEN_FOR_ROLE');

    const invalid = await mutate(`/api/projects/${FX.projectA}/status`, faculty1, 'PATCH', { status: 'nope' });
    expect(invalid.status).toBe(400);
    const body = await json(invalid);
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(typeof body.error).toBe('string');
    expect(JSON.stringify(body)).not.toMatch(/ZodError|stack|at .*\.ts/);
  });
});
