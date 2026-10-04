import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX, setProjectStatus, withDb } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';
import { arrangeFieldWork, code, makeEvidence, makeVisit } from '../support/field-work';
import { rows } from '../support/domain';

let admin: Session, faculty1: Session, faculty2: Session, studentA: Session, studentB: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [admin, faculty1, faculty2, studentA, studentB] = await Promise.all([
    login(FX.users.admin.email), login(FX.users.faculty1.email), login(FX.users.faculty2.email),
    login(FX.users.studentA.email), login(FX.users.studentB.email),
  ]);
});

/** Known baseline for every test: both projects IN_PROGRESS with a community, no visits, only the fixture period + SUBMITTED updates. */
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

const monitoring = (s: Session | null, teamId: string) => call(`/api/teams/${teamId}/monitoring`, s ? { session: s } : {});
type Mon = {
  team: { id: string; name: string; cycle: { name: string } | null }; members: { name: string; isLeader: boolean }[]; faculty: { name: string }[];
  project: { id: string; title: string; status: string; history: { toStatus: string }[] } | null; community: { name: string } | null;
  weekly: { summary: Record<string, number>; periods: { period: { id: string; weekNumber: string }; progress: string; update: Record<string, unknown> | null; review: { remarks: string; reviewerName: string } | null }[] };
  fieldWork: { visitCount: number; evidenceCount: number; lastVisitAt: string | null; recentVisits: { id: string; title: string; evidence: Record<string, unknown>[] }[] };
  attention: { code: string; reportingPeriodId?: string; weeklyUpdateId?: string }[];
  recentActivity: { type: string; label: string }[];
};
const get = async (s: Session, teamId: string) => {
  const res = await monitoring(s, teamId);
  expect(res.status).toBe(200);
  return (await res.json()) as Mon;
};
const attentionCodes = async (s: Session, teamId: string) => (await get(s, teamId)).attention.map((a) => a.code).sort();
const MISSING = '00000000-0000-4000-8000-0000000fffff';
const addPeriod = (id: string, week: string, startOff: string, endOff: string, status = 'OPEN') =>
  withDb((db) => db.execute(sql`INSERT INTO reporting_periods (id, cycle_id, week_number, start_date, end_date, status) VALUES (${id}, ${FX.cycle}, ${week}, now() + ${startOff}::interval, now() + ${endOff}::interval, ${status}::reporting_period_status)`));

describe('authorization', () => {
  it('assigned faculty and admin may read; the response is the team they asked for', async () => {
    expect((await get(faculty1, FX.teamA)).team.id).toBe(FX.teamA);
    expect((await get(faculty2, FX.teamB)).team.id).toBe(FX.teamB);
    expect((await get(admin, FX.teamA)).team.id).toBe(FX.teamA);
    expect((await get(admin, FX.teamB)).team.id).toBe(FX.teamB);
  });
  it('faculty cannot read an unassigned team (both directions)', async () => {
    for (const [s, team] of [[faculty1, FX.teamB], [faculty2, FX.teamA]] as const) {
      const res = await monitoring(s, team);
      expect(res.status).toBe(403);
      expect(await code(res)).toBe('FORBIDDEN');
    }
  });
  it('students cannot use it, not even for their own team', async () => {
    for (const [s, team] of [[studentA, FX.teamA], [studentA, FX.teamB], [studentB, FX.teamB]] as const) {
      const res = await monitoring(s, team);
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain('Project');
    }
  });
  it('requires a session', async () => {
    expect((await monitoring(null, FX.teamA)).status).toBe(401);
  });
  it('a missing team and an unassigned team are indistinguishable to faculty; admins get a real 404', async () => {
    const missing = await monitoring(faculty1, MISSING);
    const unassigned = await monitoring(faculty1, FX.teamB);
    expect(missing.status).toBe(403);
    expect(await missing.text()).toBe(await unassigned.text());
    expect((await monitoring(admin, MISSING)).status).toBe(404);
  });
  it('malformed identifiers are 400, not a database error', async () => {
    for (const bad of ['not-a-uuid', '123', 'x%27%20OR%201%3D1']) {
      const res = await monitoring(faculty1, bad);
      expect(res.status).toBe(400);
      expect(await code(res)).toBe('VALIDATION_FAILED');
    }
  });
  it('is read-only: no write method exists on it', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await mutate(`/api/teams/${FX.teamA}/monitoring`, faculty1, method, { status: 'COMPLETED' });
      expect(res.status).toBeGreaterThanOrEqual(400);
    }
    expect((await rows<{ status: string }>(sql`SELECT status FROM projects WHERE id = ${FX.projectA}`))[0]!.status).toBe('IN_PROGRESS');
  });
});

describe('IDOR: guessed identifiers of another team stay closed to faculty', () => {
  it('visits, project visit lists and evidence files of an unassigned team', async () => {
    const visitB = await makeVisit(studentB, FX.projectB, { title: 'B visit' });
    const evB = await makeEvidence(studentB, visitB, { name: 'b.png' });
    expect((await call(`/api/field-visits/${visitB}`, { session: faculty1 })).status).toBe(403);
    expect((await call(`/api/projects/${FX.projectB}/field-visits`, { session: faculty1 })).status).toBe(403);
    expect((await call(`/api/evidence/${evB}/file`, { session: faculty1 })).status).toBe(403);
    // ...while the team's own faculty can read them (this is what the monitoring page links to).
    expect((await call(`/api/field-visits/${visitB}`, { session: faculty2 })).status).toBe(200);
    expect((await call(`/api/evidence/${evB}/file`, { session: faculty2 })).status).toBe(200);
  });
});

describe('aggregation', () => {
  it('composes team, members, faculty, project, community and cycle for the requested team', async () => {
    const m = await get(faculty1, FX.teamA);
    expect(m.team).toMatchObject({ id: FX.teamA, name: 'Team A', cycle: { name: 'Test Cycle' } });
    expect(m.members.map((x) => x.name)).toEqual(['Student A']);
    expect(m.faculty.map((x) => x.name)).toEqual(['Faculty One']);
    expect(m.project).toMatchObject({ id: FX.projectA, title: 'Project A', status: 'IN_PROGRESS' });
    expect(m.community?.name).toBe('Community A');
  });
  it('flags the team leader', async () => {
    await withDb((db) => db.execute(sql`UPDATE teams SET leader_id = (SELECT id FROM student_profiles WHERE user_id = ${FX.users.studentA.id}) WHERE id = ${FX.teamA}`));
    expect((await get(faculty1, FX.teamA)).members[0]!.isLeader).toBe(true);
  });
  it('a team without a project still returns a valid, empty view', async () => {
    await withDb(async (db) => {
      await db.execute(sql`DELETE FROM project_status_history WHERE project_id = ${FX.projectA}`);
      await db.execute(sql`DELETE FROM communities WHERE project_id = ${FX.projectA}`);
      await db.execute(sql`DELETE FROM projects WHERE id = ${FX.projectA}`);
    });
    const m = await get(faculty1, FX.teamA);
    await withDb((db) => db.execute(sql`INSERT INTO projects (id, team_id, title, description, status) VALUES (${FX.projectA}, ${FX.teamA}, 'Project A', 'Approved project A', 'APPROVED')`)); // restore for later tests
    expect(m.project).toBeNull();
    expect(m.community).toBeNull();
    expect(m.fieldWork).toMatchObject({ visitCount: 0, evidenceCount: 0, recentVisits: [] });
    expect(m.attention.map((a) => a.code)).toContain('NO_PROJECT');
  });
  it('counts visits and live evidence, lists newest visit first, and exposes only the public evidence shape', async () => {
    const older = await makeVisit(studentA, FX.projectA, { title: 'Older', visitedAt: new Date(Date.now() - 5 * 86_400_000).toISOString() });
    const newer = await makeVisit(studentA, FX.projectA, { title: 'Newer', visitedAt: new Date(Date.now() - 86_400_000).toISOString() });
    await makeEvidence(studentA, older, { name: 'one.png' });
    const gone = await makeEvidence(studentA, newer, { name: 'two.png' });
    await makeEvidence(studentA, newer, { name: 'three.png', fields: { latitude: '12.5', longitude: '77.5', locationSource: 'MANUAL' } });
    expect((await mutate(`/api/evidence/${gone}`, studentA, 'DELETE')).status).toBe(200);

    const m = await get(faculty1, FX.teamA);
    expect(m.fieldWork.visitCount).toBe(2);
    expect(m.fieldWork.evidenceCount).toBe(2); // the deleted one is not counted
    expect(m.fieldWork.recentVisits.map((v) => v.title)).toEqual(['Newer', 'Older']);
    const located = m.fieldWork.recentVisits[0]!.evidence;
    expect(located).toHaveLength(1);
    expect(located[0]).toMatchObject({ fileName: 'three.png', latitude: 12.5, longitude: 77.5, locationSource: 'MANUAL' });
    expect(JSON.stringify(m)).not.toMatch(/storageKey|contentSha256|storage_key|content_sha256/);
    expect(m.recentActivity.map((a) => a.type)).toEqual(expect.arrayContaining(['FIELD_VISIT_RECORDED', 'EVIDENCE_UPLOADED', 'WEEKLY_UPDATE_SUBMITTED']));
  });
  it('lists weekly progress per expected period with review remarks, newest period first', async () => {
    await addPeriod('00000000-0000-4000-8000-000000000121', 'Week 0', '-20 days', '-13 days', 'CLOSED');
    await withDb(async (db) => {
      await db.execute(sql`INSERT INTO weekly_updates (id, team_id, reporting_period_id, summary, work_completed, next_steps, status, submitted_at) VALUES ('00000000-0000-4000-8000-000000000133', ${FX.teamA}, '00000000-0000-4000-8000-000000000121', 'old', 'old work', 'old next', 'REVIEWED', now() - interval '14 days')`);
      await db.execute(sql`INSERT INTO faculty_reviews (weekly_update_id, faculty_id, remarks) VALUES ('00000000-0000-4000-8000-000000000133', (SELECT id FROM faculty_profiles WHERE user_id = ${FX.users.faculty1.id}), 'Well done')`);
    });
    const m = await get(faculty1, FX.teamA);
    expect(m.weekly.periods.map((p) => [p.period.weekNumber, p.progress])).toEqual([['Week 1', 'SUBMITTED'], ['Week 0', 'REVIEWED']]);
    expect(m.weekly.periods[1]!.review).toMatchObject({ remarks: 'Well done', reviewerName: 'Faculty One' });
    expect(m.weekly.periods[0]!.update).toMatchObject({ status: 'SUBMITTED', summary: 'A summary' });
    expect(m.weekly.summary).toMatchObject({ expected: 2, submitted: 1, reviewed: 1, missing: 0 });
  });
  it('shows that a draft exists but never its content', async () => {
    await withDb((db) => db.execute(sql`UPDATE weekly_updates SET status = 'DRAFT', submitted_at = NULL, summary = 'SECRET DRAFT TEXT' WHERE id = ${FX.updateA}`));
    const m = await get(faculty1, FX.teamA);
    expect(m.weekly.periods[0]!.progress).toBe('DRAFT');
    expect(m.weekly.periods[0]!.update).toMatchObject({ status: 'DRAFT' });
    expect(JSON.stringify(m)).not.toContain('SECRET DRAFT TEXT');
  });
  it('reflects the existing review workflow: reviewing moves the item out of attention', async () => {
    expect(await attentionCodes(faculty1, FX.teamA)).toEqual(['WEEKLY_UPDATE_UNREVIEWED']);
    const res = await mutate(`/api/weekly-updates/${FX.updateA}/review`, faculty1, 'POST', { status: 'REVIEWED', remarks: 'Good' });
    expect(res.status).toBe(200);
    const m = await get(faculty1, FX.teamA);
    expect(m.attention).toEqual([]);
    expect(m.weekly.periods[0]).toMatchObject({ progress: 'REVIEWED', review: { remarks: 'Good' } });
  });
});

describe('attention items (deterministic rules)', () => {
  it('flags an unreviewed submission and links it to its update and period', async () => {
    const m = await get(faculty1, FX.teamA);
    expect(m.attention).toEqual([expect.objectContaining({ code: 'WEEKLY_UPDATE_UNREVIEWED', weeklyUpdateId: FX.updateA, reportingPeriodId: FX.period })]);
  });
  it('flags a missing update only for an expected period that is over', async () => {
    await addPeriod('00000000-0000-4000-8000-000000000122', 'Week 2', '-12 days', '-5 days');
    await addPeriod('00000000-0000-4000-8000-000000000123', 'Week 3', '1 day', '8 days');
    await addPeriod('00000000-0000-4000-8000-000000000124', 'Week 4 (draft)', '-30 days', '-25 days', 'DRAFT');
    await withDb((db) => db.execute(sql`UPDATE teams SET created_at = now() - interval '60 days'`));
    const m = await get(faculty1, FX.teamA);
    expect(m.attention.filter((a) => a.code === 'WEEKLY_UPDATE_MISSING').map((a) => a.reportingPeriodId)).toEqual(['00000000-0000-4000-8000-000000000122']);
    expect(m.weekly.periods.find((p) => p.period.weekNumber === 'Week 3')!.progress).toBe('NOT_STARTED');
    expect(m.weekly.periods.some((p) => p.period.weekNumber.includes('draft'))).toBe(false);
  });
  it('does not blame a team for periods that ended before it existed', async () => {
    await addPeriod('00000000-0000-4000-8000-000000000125', 'Ancient', '-200 days', '-190 days', 'CLOSED');
    expect((await get(faculty1, FX.teamA)).weekly.periods.map((p) => p.period.weekNumber)).toEqual(['Week 1']);
    await withDb((db) => db.execute(sql`UPDATE teams SET created_at = now() - interval '300 days' WHERE id = ${FX.teamA}`));
    expect(await attentionCodes(faculty1, FX.teamA)).toEqual(['WEEKLY_UPDATE_MISSING', 'WEEKLY_UPDATE_UNREVIEWED']);
  });
  it('flags an outstanding revision request', async () => {
    await withDb((db) => db.execute(sql`UPDATE weekly_updates SET status = 'NEEDS_REVISION' WHERE id = ${FX.updateA}`));
    expect(await attentionCodes(faculty1, FX.teamA)).toEqual(['WEEKLY_REVISION_OUTSTANDING']);
  });
  it('project lifecycle items follow the existing workflow states', async () => {
    await withDb((db) => db.execute(sql`UPDATE weekly_updates SET status = 'REVIEWED' WHERE team_id = ${FX.teamA}`));
    await setProjectStatus(FX.projectA, 'PROPOSED');
    expect(await attentionCodes(faculty1, FX.teamA)).toEqual(['PROJECT_AWAITING_DECISION']);
    await setProjectStatus(FX.projectA, 'APPROVED');
    expect(await attentionCodes(faculty1, FX.teamA)).toEqual(['PROJECT_AWAITING_START']);
    await setProjectStatus(FX.projectA, 'COMPLETED');
    expect(await attentionCodes(faculty1, FX.teamA)).toEqual([]);
  });
  it('an IN_PROGRESS project without a community is flagged (visits are blocked); having no visits is not', async () => {
    await withDb((db) => db.execute(sql`UPDATE weekly_updates SET status = 'REVIEWED' WHERE team_id = ${FX.teamA}`));
    expect(await attentionCodes(faculty1, FX.teamA)).toEqual([]); // community exists, zero visits: nothing flagged
    await withDb((db) => db.execute(sql`DELETE FROM communities WHERE project_id = ${FX.projectA}`));
    expect(await attentionCodes(faculty1, FX.teamA)).toEqual(['COMMUNITY_MISSING']);
  });
});

describe('data isolation', () => {
  it("no trace of another team's data appears in a monitoring response", async () => {
    const visitA = await makeVisit(studentA, FX.projectA, { title: 'A visit' });
    await makeEvidence(studentA, visitA, { name: 'a-evidence.png' });
    const visitB = await makeVisit(studentB, FX.projectB, { title: 'ZZZ B visit' });
    const evB = await makeEvidence(studentB, visitB, { name: 'zzz-b-evidence.png' });
    await withDb((db) => db.execute(sql`UPDATE weekly_updates SET summary = 'ZZZ B SUMMARY' WHERE id = ${FX.updateB}`));
    const body = JSON.stringify(await get(faculty1, FX.teamA));
    for (const needle of ['Team B', 'Project B', 'Community B', 'Student B', 'Faculty Two', 'ZZZ', FX.teamB, FX.projectB, visitB, evB, FX.updateB]) {
      expect(body).not.toContain(needle);
    }
    // The admin view of A is the same data as faculty1's (same team, same relationships).
    const ids = async (s: Session) => (await get(s, FX.teamA)).fieldWork.recentVisits.map((v) => v.id);
    expect(await ids(admin)).toEqual(await ids(faculty1));
  });
});
