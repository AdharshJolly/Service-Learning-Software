import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX, setProjectStatus, withDb } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';
import { arrangeFieldWork } from '../support/field-work';

let admin: Session, faculty1: Session, faculty2: Session, studentA: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [admin, faculty1, faculty2, studentA] = await Promise.all([
    login(FX.users.admin.email), login(FX.users.faculty1.email), login(FX.users.faculty2.email), login(FX.users.studentA.email),
  ]);
});

/** Baseline: both projects IN_PROGRESS with a community, one fixture period with a SUBMITTED update per team. */
beforeEach(async () => {
  await arrangeFieldWork();
  await withDb(async (db) => {
    await db.execute(sql`DELETE FROM faculty_reviews`);
    await db.execute(sql`DELETE FROM weekly_updates WHERE id NOT IN (${FX.updateA}, ${FX.updateB})`);
    await db.execute(sql`UPDATE weekly_updates SET status = 'SUBMITTED', summary = CASE WHEN team_id = ${FX.teamA} THEN 'A summary' ELSE 'B summary' END, submitted_at = now()`);
    await db.execute(sql`DELETE FROM reporting_periods WHERE id <> ${FX.period}`);
    await db.execute(sql`UPDATE reporting_periods SET status = 'OPEN', end_date = now() + interval '6 days' WHERE id = ${FX.period}`);
    await db.execute(sql`UPDATE teams SET created_at = now() - interval '90 days'`);
  });
});

type Team = { teamId: string; name: string; project: { status: string } | null; hasCommunity: boolean; pendingReviews: number; attention: { code: string; reportingPeriodId?: string }[]; weekly: Record<string, number>; lastActivityAt: string | null };
type Overview = { summary: Record<string, number>; teams: Team[]; attention: { code: string; teamId: string; teamName: string; projectTitle: string | null }[] };
const overview = (s: Session | null, query = '') => call(`/api/faculty/overview${query}`, s ? { session: s } : {});
const get = async (s: Session) => { const r = await overview(s); expect(r.status).toBe(200); return (await r.json()) as Overview; };
const monitoring = async (s: Session, teamId: string) => (await (await call(`/api/teams/${teamId}/monitoring`, { session: s })).json()) as { attention: { code: string; reportingPeriodId?: string }[]; weekly: { summary: Record<string, number> } };
const keyed = (a: { code: string; reportingPeriodId?: string }[]) => a.map((x) => `${x.code}:${x.reportingPeriodId ?? ''}`).sort();
const codes = (t: Team) => t.attention.map((a) => a.code).sort();

describe('authorization and scope', () => {
  it('faculty see only their assigned team; admin sees all', async () => {
    expect((await get(faculty1)).teams.map((t) => t.teamId)).toEqual([FX.teamA]);
    expect((await get(faculty2)).teams.map((t) => t.teamId)).toEqual([FX.teamB]);
    expect((await get(admin)).teams.map((t) => t.teamId).sort()).toEqual([FX.teamA, FX.teamB].sort());
  });
  it('students are denied and anonymous callers get 401', async () => {
    const res = await overview(studentA);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain('Team');
    expect((await overview(null)).status).toBe(401);
  });
  it('the other team never appears anywhere in the faculty response', async () => {
    const body = JSON.stringify(await get(faculty1));
    for (const secret of ['Team B', 'Project B', FX.teamB, FX.projectB, 'B summary']) expect(body).not.toContain(secret);
  });
  it('client-supplied identifiers do not change the scope', async () => {
    for (const q of [`?facultyId=${FX.users.faculty2.id}`, `?teamId=${FX.teamB}`, `?userId=${FX.users.faculty2.id}`]) {
      const res = await overview(faculty1, q);
      expect(res.status).toBe(200);
      expect(((await res.json()) as Overview).teams.map((t) => t.teamId)).toEqual([FX.teamA]);
    }
  });
  it('is read-only: no write method exists', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect((await mutate('/api/faculty/overview', faculty1, method, {})).status).toBeGreaterThanOrEqual(400);
  });
  it('faculty with no assigned teams get a valid empty overview', async () => {
    await withDb((db) => db.execute(sql`DELETE FROM faculty_assignments WHERE team_id = ${FX.teamA}`));
    const o = await get(faculty1);
    await withDb((db) => db.execute(sql`INSERT INTO faculty_assignments (team_id, faculty_id) SELECT ${FX.teamA}, id FROM faculty_profiles WHERE user_id = ${FX.users.faculty1.id}`));
    expect(o.teams).toEqual([]);
    expect(o.attention).toEqual([]);
    expect(o.summary).toMatchObject({ totalTeams: 0, activeProjects: 0, pendingReviews: 0, teamsNeedingAttention: 0 });
  });
});

describe('aggregation', () => {
  it('summarises one team in progress with a submitted update', async () => {
    const o = await get(faculty1);
    expect(o.summary).toEqual({ totalTeams: 1, activeProjects: 1, teamsWithoutActiveProject: 0, awaitingProjectDecision: 0, setupIncomplete: 0, pendingReviews: 1, teamsWithPendingReviews: 1, teamsNeedingRevisionFollowUp: 0, teamsNeedingAttention: 1 });
    expect(o.teams[0]).toMatchObject({ name: 'Team A', hasCommunity: true, pendingReviews: 1, project: { status: 'IN_PROGRESS' } });
    expect(o.attention).toEqual([expect.objectContaining({ code: 'WEEKLY_UPDATE_UNREVIEWED', teamId: FX.teamA, teamName: 'Team A', projectTitle: 'Project A' })]);
  });
  it('admin totals cover both teams', async () => {
    expect((await get(admin)).summary).toMatchObject({ totalTeams: 2, activeProjects: 2, pendingReviews: 2, teamsWithPendingReviews: 2 });
  });
  it('project lifecycle states: proposed, approved, completed', async () => {
    await setProjectStatus(FX.projectA, 'PROPOSED');
    let o = await get(faculty1);
    expect(codes(o.teams[0]!)).toContain('PROJECT_AWAITING_DECISION');
    expect(o.summary).toMatchObject({ awaitingProjectDecision: 1, activeProjects: 0, teamsWithoutActiveProject: 1 });
    await setProjectStatus(FX.projectA, 'APPROVED');
    o = await get(faculty1);
    expect(codes(o.teams[0]!)).toContain('PROJECT_AWAITING_START');
    await setProjectStatus(FX.projectA, 'COMPLETED');
    o = await get(faculty1);
    expect(o.summary).toMatchObject({ activeProjects: 0, teamsWithoutActiveProject: 1 });
  });
  it('missing community and missing project count as incomplete setup', async () => {
    await withDb((db) => db.execute(sql`DELETE FROM communities WHERE project_id = ${FX.projectA}`));
    let o = await get(faculty1);
    expect(codes(o.teams[0]!)).toContain('COMMUNITY_MISSING');
    expect(o.summary.setupIncomplete).toBe(1);
    await withDb(async (db) => {
      await db.execute(sql`DELETE FROM project_status_history WHERE project_id = ${FX.projectA}`);
      await db.execute(sql`DELETE FROM projects WHERE id = ${FX.projectA}`);
    });
    o = await get(faculty1);
    await withDb((db) => db.execute(sql`INSERT INTO projects (id, team_id, title, description, status) VALUES (${FX.projectA}, ${FX.teamA}, 'Project A', 'Approved project A', 'APPROVED')`));
    expect(o.teams[0]).toMatchObject({ project: null, hasCommunity: false });
    expect(codes(o.teams[0]!)).toEqual(['NO_PROJECT', 'WEEKLY_UPDATE_UNREVIEWED']);
    expect(o.summary).toMatchObject({ activeProjects: 0, setupIncomplete: 1, teamsNeedingAttention: 1 });
  });
  it('missing update, unreviewed and revision follow-up on one team; reviews are not double counted', async () => {
    await withDb(async (db) => {
      await db.execute(sql`INSERT INTO reporting_periods (id, cycle_id, week_number, start_date, end_date, status) VALUES
        ('00000000-0000-4000-8000-000000000121', ${FX.cycle}, 'Week 0', now() - interval '20 days', now() - interval '14 days', 'CLOSED'),
        ('00000000-0000-4000-8000-000000000122', ${FX.cycle}, 'Week 0b', now() - interval '13 days', now() - interval '8 days', 'CLOSED')`);
      await db.execute(sql`INSERT INTO weekly_updates (id, team_id, reporting_period_id, summary, work_completed, next_steps, status, submitted_at) VALUES
        ('00000000-0000-4000-8000-000000000181', ${FX.teamA}, '00000000-0000-4000-8000-000000000122', 's', 'w', 'n', 'NEEDS_REVISION', now() - interval '9 days')`);
    });
    const o = await get(faculty1);
    expect(codes(o.teams[0]!)).toEqual(['WEEKLY_REVISION_OUTSTANDING', 'WEEKLY_UPDATE_MISSING', 'WEEKLY_UPDATE_UNREVIEWED']);
    expect(o.teams[0]!.pendingReviews).toBe(1);
    expect(o.summary).toMatchObject({ pendingReviews: 1, teamsWithPendingReviews: 1, teamsNeedingRevisionFollowUp: 1, teamsNeedingAttention: 1 });
    expect(o.teams[0]!.weekly).toMatchObject({ expected: 3, submitted: 1, needsRevision: 1, missing: 1 });
  });
  it('a team created mid-cycle owes nothing for earlier periods', async () => {
    await withDb(async (db) => {
      await db.execute(sql`INSERT INTO reporting_periods (id, cycle_id, week_number, start_date, end_date, status) VALUES ('00000000-0000-4000-8000-000000000123', ${FX.cycle}, 'Old week', now() - interval '60 days', now() - interval '53 days', 'CLOSED')`);
      await db.execute(sql`UPDATE teams SET created_at = now() - interval '10 days' WHERE id = ${FX.teamA}`);
    });
    expect(codes((await get(faculty1)).teams[0]!)).not.toContain('WEEKLY_UPDATE_MISSING');
  });
  it('teams are ordered by attention count, then name', async () => {
    await setProjectStatus(FX.projectB, 'PROPOSED');
    await withDb((db) => db.execute(sql`UPDATE weekly_updates SET status = 'REVIEWED' WHERE id = ${FX.updateA}`));
    expect((await get(admin)).teams.map((t) => t.name)).toEqual(['Team B', 'Team A']);
  });
});

describe('consistency with team monitoring', () => {
  it('overview attention and weekly summary equal the monitoring view for every team and scenario', async () => {
    const scenarios: (() => Promise<unknown>)[] = [
      async () => undefined,
      () => setProjectStatus(FX.projectA, 'PROPOSED'),
      () => withDb((db) => db.execute(sql`UPDATE weekly_updates SET status = 'NEEDS_REVISION' WHERE id = ${FX.updateA}`)),
      () => withDb((db) => db.execute(sql`DELETE FROM communities WHERE project_id = ${FX.projectB}`)),
      () => withDb((db) => db.execute(sql`UPDATE reporting_periods SET status = 'CLOSED' WHERE id = ${FX.period}`)),
    ];
    for (const apply of scenarios) {
      await apply();
      const o = await get(admin);
      for (const t of o.teams) {
        const m = await monitoring(admin, t.teamId);
        expect(keyed(t.attention)).toEqual(keyed(m.attention));
        expect(t.weekly).toEqual(m.weekly.summary);
      }
    }
  });
});

describe('draft confidentiality and review compatibility', () => {
  it('never exposes weekly update text, drafts included', async () => {
    await withDb((db) => db.execute(sql`UPDATE weekly_updates SET status = 'DRAFT', submitted_at = NULL, summary = 'SECRET DRAFT TEXT', work_completed = 'SECRET WORK', next_steps = 'SECRET NEXT' WHERE id = ${FX.updateA}`));
    for (const s of [faculty1, admin]) {
      const text = JSON.stringify(await get(s));
      for (const secret of ['SECRET DRAFT TEXT', 'SECRET WORK', 'SECRET NEXT']) expect(text).not.toContain(secret);
    }
    // Submitted text is not in the overview either: it is the drill-down's job.
    await withDb((db) => db.execute(sql`UPDATE weekly_updates SET status = 'SUBMITTED', submitted_at = now(), summary = 'SUBMITTED TEXT' WHERE id = ${FX.updateA}`));
    expect(JSON.stringify(await get(faculty1))).not.toContain('SUBMITTED TEXT');
  });
  it('a draft does not drive last activity', async () => {
    await withDb(async (db) => {
      await db.execute(sql`UPDATE projects SET updated_at = now() - interval '30 days' WHERE id = ${FX.projectA}`);
      await db.execute(sql`UPDATE weekly_updates SET updated_at = now() - interval '20 days' WHERE id = ${FX.updateA}`);
    });
    const before = (await get(faculty1)).teams[0]!.lastActivityAt!;
    await withDb((db) => db.execute(sql`UPDATE weekly_updates SET status = 'DRAFT', submitted_at = NULL, updated_at = now() WHERE id = ${FX.updateA}`));
    const after = (await get(faculty1)).teams[0]!.lastActivityAt;
    expect(after).not.toBeNull();
    expect(Date.now() - new Date(after!).getTime()).toBeGreaterThan(25 * 86_400_000);
    expect(before).toBeTruthy();
  });
  it('reviewing through the existing review route moves the dashboard counts', async () => {
    expect((await get(faculty1)).summary.pendingReviews).toBe(1);
    expect((await mutate(`/api/weekly-updates/${FX.updateA}/review`, faculty1, 'POST', { remarks: 'Good', status: 'REVIEWED' })).status).toBe(200);
    expect((await get(faculty1)).summary).toMatchObject({ pendingReviews: 0, teamsWithPendingReviews: 0, teamsNeedingAttention: 0 });
    // Requesting a revision is not a pending review but is follow-up work.
    await withDb((db) => db.execute(sql`UPDATE weekly_updates SET status = 'SUBMITTED' WHERE id = ${FX.updateA}`));
    expect((await mutate(`/api/weekly-updates/${FX.updateA}/review`, faculty1, 'POST', { remarks: 'Redo', status: 'NEEDS_REVISION' })).status).toBe(200);
    expect((await get(faculty1)).summary).toMatchObject({ pendingReviews: 0, teamsNeedingRevisionFollowUp: 1 });
  });
});
