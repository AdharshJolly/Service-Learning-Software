import { describe, it, expect } from 'vitest';
import { deriveAttention, isExpectedPeriod, weeklyProgress, type PeriodFacts, type UpdateFacts } from '../../src/domain/monitoring';

const now = new Date('2026-06-15T12:00:00Z');
const day = 86_400_000;
const at = (offsetDays: number) => new Date(now.getTime() + offsetDays * day);
const period = (id: string, startOff: number, endOff: number, status: PeriodFacts['status'] = 'OPEN'): PeriodFacts =>
  ({ id, weekNumber: `Week ${id}`, startDate: at(startOff), endDate: at(endOff), status });
const update = (id: string, periodId: string, status: UpdateFacts['status'], submitted = true): UpdateFacts =>
  ({ id, reportingPeriodId: periodId, status, submittedAt: submitted ? at(-1) : null });
const base = { now, teamCreatedAt: at(-90), project: { status: 'IN_PROGRESS' as const }, hasCommunity: true, periods: [] as PeriodFacts[], updates: [] as UpdateFacts[] };
const codes = (input: Parameters<typeof deriveAttention>[0]) => deriveAttention(input).map((i) => i.code);

describe('weeklyProgress', () => {
  const open = period('1', -1, 6);
  const over = period('2', -14, -7);
  it('no update: not started while the period runs, missing once it is over', () => {
    expect(weeklyProgress(open, undefined, now)).toBe('NOT_STARTED');
    expect(weeklyProgress(over, undefined, now)).toBe('MISSING');
  });
  it('a CLOSED period is over even if its end date is in the future', () => {
    expect(weeklyProgress(period('3', -1, 6, 'CLOSED'), undefined, now)).toBe('MISSING');
  });
  it('a draft counts as nothing submitted once the period is over', () => {
    expect(weeklyProgress(open, update('u', '1', 'DRAFT', false), now)).toBe('DRAFT');
    expect(weeklyProgress(over, update('u', '2', 'DRAFT', false), now)).toBe('MISSING');
  });
  it('submitted / reviewed / needs-revision pass through, even after the period is over', () => {
    for (const s of ['SUBMITTED', 'REVIEWED', 'NEEDS_REVISION'] as const) expect(weeklyProgress(over, update('u', '2', s), now)).toBe(s);
  });
});

describe('isExpectedPeriod', () => {
  it('DRAFT periods are never expected', () => expect(isExpectedPeriod(period('1', 1, 8, 'DRAFT'), at(-90), false)).toBe(false));
  it('periods that ended before the team existed are not expected, unless it reported anyway', () => {
    const old = period('1', -100, -93);
    expect(isExpectedPeriod(old, at(-90), false)).toBe(false);
    expect(isExpectedPeriod(old, at(-90), true)).toBe(true);
  });
});

describe('deriveAttention', () => {
  it('a healthy team has nothing to flag, and no rule exists for field visits', () => {
    expect(codes({ ...base, periods: [period('1', -1, 6)], updates: [update('u', '1', 'REVIEWED')] })).toEqual([]);
  });
  it('no project', () => expect(codes({ ...base, project: null })).toEqual(['NO_PROJECT']));
  it('project awaiting a decision / a start', () => {
    expect(codes({ ...base, project: { status: 'PROPOSED' } })).toEqual(['PROJECT_AWAITING_DECISION']);
    expect(codes({ ...base, project: { status: 'APPROVED' } })).toEqual(['PROJECT_AWAITING_START']);
    for (const status of ['REJECTED', 'COMPLETED'] as const) expect(codes({ ...base, project: { status } })).toEqual([]);
  });
  it('missing community matters only while field work is open (IN_PROGRESS)', () => {
    expect(codes({ ...base, hasCommunity: false })).toEqual(['COMMUNITY_MISSING']);
    expect(codes({ ...base, hasCommunity: false, project: { status: 'PROPOSED' } })).toEqual(['PROJECT_AWAITING_DECISION']);
  });
  it('missing weekly update: only for expected periods that are over', () => {
    const periods = [period('1', -14, -7), period('2', -1, 6), period('3', -200, -190), period('4', 3, 10, 'DRAFT')];
    const items = deriveAttention({ ...base, periods });
    expect(items.map((i) => [i.code, i.reportingPeriodId])).toEqual([['WEEKLY_UPDATE_MISSING', '1']]);
  });
  it('unreviewed and revision-outstanding updates', () => {
    const periods = [period('1', -14, -7), period('2', -6, -1)];
    const items = deriveAttention({ ...base, periods, updates: [update('a', '1', 'SUBMITTED'), update('b', '2', 'NEEDS_REVISION')] });
    expect(items.map((i) => [i.code, i.weeklyUpdateId])).toEqual([['WEEKLY_UPDATE_UNREVIEWED', 'a'], ['WEEKLY_REVISION_OUTSTANDING', 'b']]);
  });
  it('reviewed updates and in-time drafts are not flagged', () => {
    expect(codes({ ...base, periods: [period('1', -14, -7), period('2', -1, 6)], updates: [update('a', '1', 'REVIEWED'), update('b', '2', 'DRAFT', false)] })).toEqual([]);
  });
  it('is deterministic for the same input', () => {
    const input = { ...base, periods: [period('1', -14, -7)], updates: [] };
    expect(deriveAttention(input)).toEqual(deriveAttention(input));
  });
});
