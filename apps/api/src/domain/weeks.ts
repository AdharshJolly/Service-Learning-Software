/**
 * Project weeks: the weekly-report calendar derived from a project's lifecycle (replaces admin-defined reporting periods).
 * Pure: no HTTP, no database, no clock (`now` is passed in).
 *
 * Week 1 starts the instant the project goes IN_PROGRESS (`startedAt`); every following week is the next rolling 7 days.
 * Counting stops at `completedAt`: the final, partial week still counts. Weeks that have not started yet do not exist.
 * A week is "late" when its update was submitted after the week ended; lateness is computed, never stored.
 * If a project ever re-enters IN_PROGRESS it gets a new `startedAt` and the count restarts at week 1.
 */

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export interface ProjectWeek {
  weekNumber: number;
  /** Inclusive start of the week. */
  start: Date;
  /** Exclusive end of the week: the full 7 days, or `completedAt` for the final partial week. Submissions after this are late. */
  end: Date;
  /** True when `now` falls inside this week (never true once the project is completed). */
  current: boolean;
}

/** Weeks owed so far, oldest first. Empty until the project has started. */
export function weeksFor(startedAt: Date | null, completedAt: Date | null, now: Date): ProjectWeek[] {
  if (!startedAt) return [];
  const startMs = startedAt.getTime();
  // The clock stops at completion; before that it runs up to `now`.
  const stopMs = Math.min(completedAt ? completedAt.getTime() : Infinity, now.getTime());
  if (stopMs < startMs) return [];

  // Number of weeks that have begun: ceil, with a zero-length span still counting as week 1.
  const count = Math.max(1, Math.ceil((stopMs - startMs) / WEEK_MS));
  const weeks: ProjectWeek[] = [];
  for (let n = 1; n <= count; n++) {
    const start = new Date(startMs + (n - 1) * WEEK_MS);
    const fullEnd = startMs + n * WEEK_MS;
    const end = new Date(completedAt ? Math.min(fullEnd, completedAt.getTime()) : fullEnd);
    weeks.push({ weekNumber: n, start, end, current: !completedAt && n === count });
  }
  return weeks;
}

/** One week by number, or null if that week does not exist yet (or never will). */
export function weekFor(startedAt: Date | null, completedAt: Date | null, now: Date, weekNumber: number): ProjectWeek | null {
  return weeksFor(startedAt, completedAt, now).find((w) => w.weekNumber === weekNumber) ?? null;
}

/** An update is late when it was submitted after its week ended. A not-yet-submitted update is never "late" (it is overdue: see `isOverdue`). */
export function isLate(week: Pick<ProjectWeek, 'end'>, submittedAt: Date | null): boolean {
  return submittedAt !== null && submittedAt.getTime() > week.end.getTime();
}

/** A week with no submission whose end has passed. */
export function isOverdue(week: Pick<ProjectWeek, 'end'>, now: Date): boolean {
  return now.getTime() > week.end.getTime();
}
