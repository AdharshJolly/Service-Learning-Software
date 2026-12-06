import { describe, it, expect } from 'vitest';
import { deriveAttention, weeklyProgress, weeklyRows, type UpdateFacts, type WeekFacts } from '../../src/domain/monitoring';

const now = new Date('2026-06-15T12:00:00Z');
const day = 86_400_000;
const at = (offsetDays: number) => new Date(now.getTime() + offsetDays * day);
const week = (weekNumber: number, startOff: number, endOff: number): WeekFacts => ({ weekNumber, start: at(startOff), end: at(endOff) });
const update = (id: string, weekNumber: number, status: UpdateFacts['status'], submitted = true): UpdateFacts =>
  ({ id, weekNumber, status, submittedAt: submitted ? at(-1) : null });
const base = { now, project: { status: 'IN_PROGRESS' as const }, hasCommunity: true, weeks: [] as WeekFacts[], updates: [] as UpdateFacts[] };
const codes = (input: Parameters<typeof deriveAttention>[0]) => deriveAttention(input).map((i) => i.code);

describe('weeklyProgress', () => {
  const open = week(2, -1, 6);
  const over = week(1, -14, -7);
  it('no update: not started while the week runs, missing once it is over', () => {
    expect(weeklyProgress(open, undefined, now)).toBe('NOT_STARTED');
    expect(weeklyProgress(over, undefined, now)).toBe('MISSING');
  });
  it('a draft counts as nothing submitted once the week is over', () => {
    expect(weeklyProgress(open, update('u', 2, 'DRAFT', false), now)).toBe('DRAFT');
    expect(weeklyProgress(over, update('u', 1, 'DRAFT', false), now)).toBe('MISSING');
  });
  it('submitted / reviewed / needs-revision pass through, even after the week is over', () => {
    for (const s of ['SUBMITTED', 'REVIEWED', 'NEEDS_REVISION'] as const) expect(weeklyProgress(over, update('u', 1, s), now)).toBe(s);
  });
});

describe('weeklyRows', () => {
  it('pairs each week with its update and flags late submissions', () => {
    const weeks = [week(1, -14, -7), week(2, -7, 0), week(3, 0, 7)];
    const rows = weeklyRows(weeks, [{ id: 'a', weekNumber: 1, status: 'SUBMITTED', submittedAt: at(-3) }, { id: 'b', weekNumber: 2, status: 'SUBMITTED', submittedAt: at(-3) }], now);
    expect(rows.map((r) => [r.week.weekNumber, r.progress, r.late])).toEqual([[1, 'SUBMITTED', true], [2, 'SUBMITTED', false], [3, 'NOT_STARTED', false]]);
  });
  it('a draft is never late', () => {
    const [row] = weeklyRows([week(1, -14, -7)], [update('d', 1, 'DRAFT', false)], now);
    expect(row?.late).toBe(false);
  });
  it('no weeks (project not started) means no rows', () => expect(weeklyRows([], [], now)).toEqual([]));
});

describe('deriveAttention', () => {
  it('a healthy team has nothing to flag, and no rule exists for field visits', () => {
    expect(codes({ ...base, weeks: [week(1, -1, 6)], updates: [update('u', 1, 'REVIEWED')] })).toEqual([]);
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
  it('missing weekly update: only for weeks that are over', () => {
    const items = deriveAttention({ ...base, weeks: [week(1, -14, -7), week(2, -1, 6)] });
    expect(items.map((i) => [i.code, i.weekNumber])).toEqual([['WEEKLY_UPDATE_MISSING', 1]]);
  });
  it('a team with no started project has no weeks and so no missing updates', () => {
    expect(codes({ ...base, project: { status: 'APPROVED' }, weeks: [] })).toEqual(['PROJECT_AWAITING_START']);
  });
  it('unreviewed and revision-outstanding updates', () => {
    const items = deriveAttention({ ...base, weeks: [week(1, -14, -7), week(2, -6, -1)], updates: [update('a', 1, 'SUBMITTED'), update('b', 2, 'NEEDS_REVISION')] });
    expect(items.map((i) => [i.code, i.weeklyUpdateId])).toEqual([['WEEKLY_UPDATE_UNREVIEWED', 'a'], ['WEEKLY_REVISION_OUTSTANDING', 'b']]);
  });
  it('reviewed updates and in-time drafts are not flagged', () => {
    expect(codes({ ...base, weeks: [week(1, -14, -7), week(2, -1, 6)], updates: [update('a', 1, 'REVIEWED'), update('b', 2, 'DRAFT', false)] })).toEqual([]);
  });
  it('is deterministic for the same input', () => {
    const input = { ...base, weeks: [week(1, -14, -7)], updates: [] };
    expect(deriveAttention(input)).toEqual(deriveAttention(input));
  });
});
