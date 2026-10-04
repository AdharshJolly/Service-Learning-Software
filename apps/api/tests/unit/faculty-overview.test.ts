import { describe, it, expect } from 'vitest';
import { deriveAttention, pendingReviewCount, summarizeWeekly, weeklyRows, type PeriodFacts, type UpdateFacts } from '../../src/domain/monitoring';
import { byAttention, summarizeOverview, summarizeTeam, type TeamOverviewInput } from '../../src/domain/faculty-overview';
import { deriveNotificationEvents } from '../../src/domain/notifications';

const now = new Date('2026-06-15T12:00:00Z');
const day = 86_400_000;
const at = (o: number) => new Date(now.getTime() + o * day);
const period = (id: string, s: number, e: number, status: PeriodFacts['status'] = 'OPEN'): PeriodFacts => ({ id, weekNumber: `Week ${id}`, startDate: at(s), endDate: at(e), status });
const update = (id: string, periodId: string, status: UpdateFacts['status']): UpdateFacts => ({ id, reportingPeriodId: periodId, status, submittedAt: status === 'DRAFT' ? null : at(-1) });
const team = (over: Partial<TeamOverviewInput> = {}): TeamOverviewInput => ({
  now, teamCreatedAt: at(-90), teamId: 't1', name: 'Team', cycle: { id: 'c', name: 'Cycle' },
  project: { id: 'p', title: 'P', status: 'IN_PROGRESS' }, hasCommunity: true, periods: [], updates: [], lastActivityAt: null, ...over,
});

describe('shared weekly rows', () => {
  it('team created mid-cycle owes nothing for periods that ended before it existed', () => {
    const rows = weeklyRows([period('old', -100, -93), period('now', -1, 6)], [], at(-90), now);
    expect(rows.map((r) => r.period.id)).toEqual(['now']);
  });
  it('summary counts every progress bucket once', () => {
    const periods = [period('1', -30, -23), period('2', -22, -15), period('3', -14, -7), period('4', -6, -1), period('5', -1, 6)];
    const updates = [update('a', '1', 'REVIEWED'), update('b', '2', 'SUBMITTED'), update('c', '3', 'NEEDS_REVISION')];
    expect(summarizeWeekly(weeklyRows(periods, updates, at(-90), now))).toEqual({ expected: 5, submitted: 1, reviewed: 1, needsRevision: 1, missing: 1, draft: 0, notStarted: 1 });
  });
});

describe('overview reuses the monitoring rules', () => {
  it('a team summary carries exactly deriveAttention output for the same input', () => {
    const input = team({ project: { id: 'p', title: 'P', status: 'PROPOSED' }, periods: [period('1', -10, -3), period('2', -2, 5)], updates: [update('u', '2', 'SUBMITTED')] });
    expect(summarizeTeam(input).attention).toEqual(deriveAttention(input));
  });
  it('covers every rule', () => {
    const codes = (i: Partial<TeamOverviewInput>) => summarizeTeam(team(i)).attention.map((a) => a.code);
    expect(codes({ project: null })).toEqual(['NO_PROJECT']);
    expect(codes({ project: { id: 'p', title: 'P', status: 'PROPOSED' } })).toEqual(['PROJECT_AWAITING_DECISION']);
    expect(codes({ project: { id: 'p', title: 'P', status: 'APPROVED' } })).toEqual(['PROJECT_AWAITING_START']);
    expect(codes({ hasCommunity: false })).toEqual(['COMMUNITY_MISSING']);
    expect(codes({ periods: [period('1', -10, -3)] })).toEqual(['WEEKLY_UPDATE_MISSING']);
    expect(codes({ periods: [period('1', -1, 5)], updates: [update('u', '1', 'SUBMITTED')] })).toEqual(['WEEKLY_UPDATE_UNREVIEWED']);
    expect(codes({ periods: [period('1', -1, 5)], updates: [update('u', '1', 'NEEDS_REVISION')] })).toEqual(['WEEKLY_REVISION_OUTSTANDING']);
  });
});

describe('pending review counting', () => {
  it('counts one per submitted update, and nothing for other reasons', () => {
    const t = summarizeTeam(team({
      hasCommunity: false,
      periods: [period('1', -20, -13), period('2', -12, -5), period('3', -4, 3), period('4', -1, 6)],
      updates: [update('a', '2', 'SUBMITTED'), update('b', '3', 'SUBMITTED'), update('c', '4', 'NEEDS_REVISION')],
    }));
    expect(t.attention.length).toBe(5); // missing, community, 2x unreviewed, revision
    expect(t.pendingReviews).toBe(2);
    expect(pendingReviewCount(t.attention)).toBe(2);
  });
  it('a team with several attention reasons is one needs-attention team but its reviews are not double counted', () => {
    const s = summarizeOverview([summarizeTeam(team({ project: null, periods: [period('1', -1, 5)], updates: [update('u', '1', 'SUBMITTED')] }))]);
    expect(s).toMatchObject({ teamsNeedingAttention: 1, pendingReviews: 1, teamsWithPendingReviews: 1, setupIncomplete: 1 });
  });
});

describe('summarizeOverview', () => {
  it('empty scope is all zeros', () => {
    expect(summarizeOverview([])).toEqual({ totalTeams: 0, activeProjects: 0, teamsWithoutActiveProject: 0, awaitingProjectDecision: 0, setupIncomplete: 0, pendingReviews: 0, teamsWithPendingReviews: 0, teamsNeedingRevisionFollowUp: 0, teamsNeedingAttention: 0 });
  });
  it('aggregates across teams', () => {
    const teams = [
      summarizeTeam(team({ teamId: 'a', name: 'A' })),
      summarizeTeam(team({ teamId: 'b', name: 'B', project: { id: 'p', title: 'P', status: 'PROPOSED' } })),
      summarizeTeam(team({ teamId: 'c', name: 'C', project: null })),
      summarizeTeam(team({ teamId: 'd', name: 'D', hasCommunity: false, periods: [period('1', -1, 5)], updates: [update('u', '1', 'NEEDS_REVISION')] })),
    ];
    expect(summarizeOverview(teams)).toEqual({ totalTeams: 4, activeProjects: 2, teamsWithoutActiveProject: 2, awaitingProjectDecision: 1, setupIncomplete: 2, pendingReviews: 0, teamsWithPendingReviews: 0, teamsNeedingRevisionFollowUp: 1, teamsNeedingAttention: 3 });
  });
  it('orders teams by attention count, then name', () => {
    const a = summarizeTeam(team({ name: 'A' }));
    const b = summarizeTeam(team({ name: 'B', project: null }));
    const c = summarizeTeam(team({ name: 'C', project: null }));
    expect([a, c, b].sort(byAttention).map((t) => t.name)).toEqual(['B', 'C', 'A']);
  });
});

describe('notification boundary', () => {
  const t = summarizeTeam(team({
    teamId: 'tt', project: { id: 'p', title: 'P', status: 'PROPOSED' }, hasCommunity: false,
    periods: [period('1', -10, -3), period('2', -1, 5), period('3', -2, 4)], updates: [update('u2', '2', 'SUBMITTED'), update('u3', '3', 'NEEDS_REVISION')],
  }));
  it('maps only the three notifiable conditions, with stable dedupe keys', () => {
    const events = deriveNotificationEvents('tt', t.attention);
    expect(events.map((e) => [e.kind, e.audience, e.dedupeKey]).sort()).toEqual([
      ['PROJECT_DECISION_REQUIRED', 'FACULTY', 'PROJECT_DECISION_REQUIRED:tt:project'],
      ['REVISION_REQUESTED', 'TEAM', 'REVISION_REQUESTED:tt:u3'],
      ['WEEKLY_REVIEW_PENDING', 'FACULTY', 'WEEKLY_REVIEW_PENDING:tt:u2'],
    ]);
    expect(deriveNotificationEvents('tt', t.attention).map((e) => e.dedupeKey)).toEqual(events.map((e) => e.dedupeKey));
  });
  it('yields nothing for conditions that are not notifiable', () => {
    expect(deriveNotificationEvents('x', summarizeTeam(team({ project: null, hasCommunity: false })).attention)).toEqual([]);
  });
});
