import { describe, expect, it } from 'vitest';
import { WEEK_MS, isLate, isOverdue, weekFor, weeksFor } from '../../src/domain/weeks';

const start = new Date('2026-03-02T09:00:00.000Z');
const at = (ms: number) => new Date(start.getTime() + ms);

describe('weeksFor', () => {
  it('has no weeks before the project starts', () => {
    expect(weeksFor(null, null, at(0))).toEqual([]);
    expect(weeksFor(start, null, at(-1))).toEqual([]);
  });

  it('counts week 1 from the instant the project starts', () => {
    const weeks = weeksFor(start, null, at(0));
    expect(weeks).toHaveLength(1);
    expect(weeks[0]).toMatchObject({ weekNumber: 1, current: true });
    expect(weeks[0]!.start).toEqual(start);
    expect(weeks[0]!.end).toEqual(at(WEEK_MS));
  });

  it('is still week 1 on the last millisecond and week 2 at the boundary + 1ms', () => {
    expect(weeksFor(start, null, at(WEEK_MS - 1))).toHaveLength(1);
    expect(weeksFor(start, null, at(WEEK_MS))).toHaveLength(1);
    const two = weeksFor(start, null, at(WEEK_MS + 1));
    expect(two.map((w) => w.weekNumber)).toEqual([1, 2]);
    expect(two.map((w) => w.current)).toEqual([false, true]);
  });

  it('keeps counting rolling 7-day weeks while in progress', () => {
    const weeks = weeksFor(start, null, at(3 * WEEK_MS + 1000));
    expect(weeks.map((w) => w.weekNumber)).toEqual([1, 2, 3, 4]);
    expect(weeks[2]!.start).toEqual(at(2 * WEEK_MS));
    expect(weeks[2]!.end).toEqual(at(3 * WEEK_MS));
  });

  it('stops counting at completion and ends the final week early', () => {
    const completed = at(2 * WEEK_MS + 2 * 24 * 60 * 60 * 1000); // mid week 3
    const weeks = weeksFor(start, completed, at(10 * WEEK_MS));
    expect(weeks.map((w) => w.weekNumber)).toEqual([1, 2, 3]);
    expect(weeks[2]!.end).toEqual(completed);
    expect(weeks.some((w) => w.current)).toBe(false);
  });

  it('a project completed within its first week owes exactly one (partial) week', () => {
    const completed = at(60_000);
    const weeks = weeksFor(start, completed, at(5 * WEEK_MS));
    expect(weeks).toHaveLength(1);
    expect(weeks[0]!.end).toEqual(completed);
  });

  it('a project completed exactly on a week boundary does not owe an extra week', () => {
    const weeks = weeksFor(start, at(2 * WEEK_MS), at(9 * WEEK_MS));
    expect(weeks.map((w) => w.weekNumber)).toEqual([1, 2]);
  });

  it('ignores a completion that is still in the future', () => {
    const weeks = weeksFor(start, at(5 * WEEK_MS), at(WEEK_MS + 1));
    expect(weeks.map((w) => w.weekNumber)).toEqual([1, 2]);
    expect(weeks[1]!.current).toBe(false);
  });

  it('restarts at week 1 when the project gets a new start', () => {
    const restart = at(10 * WEEK_MS);
    expect(weeksFor(restart, null, at(10 * WEEK_MS + 1000)).map((w) => w.weekNumber)).toEqual([1]);
  });
});

describe('weekFor', () => {
  it('finds an existing week and refuses a future one', () => {
    expect(weekFor(start, null, at(WEEK_MS + 1), 2)?.weekNumber).toBe(2);
    expect(weekFor(start, null, at(WEEK_MS + 1), 3)).toBeNull();
    expect(weekFor(start, null, at(WEEK_MS + 1), 0)).toBeNull();
  });
});

describe('isLate / isOverdue', () => {
  const week = weeksFor(start, null, at(0))[0]!;

  it('is on time up to and including the end of the week', () => {
    expect(isLate(week, at(WEEK_MS - 1))).toBe(false);
    expect(isLate(week, at(WEEK_MS))).toBe(false);
  });

  it('is late after the week ended', () => {
    expect(isLate(week, at(WEEK_MS + 1))).toBe(true);
  });

  it('is never late without a submission', () => {
    expect(isLate(week, null)).toBe(false);
  });

  it('is overdue only once the week has ended', () => {
    expect(isOverdue(week, at(WEEK_MS))).toBe(false);
    expect(isOverdue(week, at(WEEK_MS + 1))).toBe(true);
  });
});
