/**
 * Faculty monitoring rules (Milestone G; docs/faculty-monitoring.md). Pure and deterministic: no HTTP, no
 * database, no clock except the `now` the caller passes in. Every attention item is derived from structured
 * data by one of the documented rules below; there is no scoring and nothing subjective.
 */
import type { ProjectStatus } from './project-workflow';
import { isLate, isOverdue } from './weeks';

export type UpdateStatus = 'DRAFT' | 'SUBMITTED' | 'REVIEWED' | 'NEEDS_REVISION';

/** A derived project week (domain/weeks.ts); only the fields the rules need. */
export interface WeekFacts { weekNumber: number; start: Date; end: Date }
export interface UpdateFacts { id: string; weekNumber: number; status: UpdateStatus; submittedAt: Date | null }

/** What the team has done for one week, as faculty should read it. */
export type WeeklyProgress = 'NOT_STARTED' | 'DRAFT' | 'SUBMITTED' | 'REVIEWED' | 'NEEDS_REVISION' | 'MISSING';

export function weeklyProgress(week: WeekFacts, update: UpdateFacts | undefined, now: Date): WeeklyProgress {
  const over = isOverdue(week, now);
  if (!update) return over ? 'MISSING' : 'NOT_STARTED';
  // A draft is private to the team: it counts as "nothing submitted" once the week is over.
  if (update.status === 'DRAFT') return over ? 'MISSING' : 'DRAFT';
  return update.status;
}

/** One week the team owes, with the team's update for it (if any), what that amounts to, and whether it was filed late. */
export interface WeeklyRow { week: WeekFacts; update: UpdateFacts | undefined; progress: WeeklyProgress; late: boolean }

/**
 * The single definition of "which weeks does this team owe, and where does each stand". Weeks come from the project's
 * start (domain/weeks.ts), so there is no admin-defined calendar. Order follows `weeks`. Used by the team monitoring
 * view, the attention rules and the faculty overview, so they cannot disagree.
 */
export function weeklyRows(weeks: WeekFacts[], updates: UpdateFacts[], now: Date): WeeklyRow[] {
  const byWeek = new Map(updates.map((u) => [u.weekNumber, u]));
  return weeks.map((week) => {
    const update = byWeek.get(week.weekNumber);
    return { week, update, progress: weeklyProgress(week, update, now), late: !!update && update.status !== 'DRAFT' && isLate(week, update.submittedAt) };
  });
}

export interface WeeklySummary { expected: number; submitted: number; reviewed: number; needsRevision: number; missing: number; draft: number; notStarted: number }

export function summarizeWeekly(rows: Pick<WeeklyRow, 'progress'>[]): WeeklySummary {
  const n = (k: WeeklyProgress) => rows.filter((r) => r.progress === k).length;
  return { expected: rows.length, submitted: n('SUBMITTED'), reviewed: n('REVIEWED'), needsRevision: n('NEEDS_REVISION'), missing: n('MISSING'), draft: n('DRAFT'), notStarted: n('NOT_STARTED') };
}

/**
 * Pending-review counting rule (docs/faculty-overview.md): one pending review per SUBMITTED weekly update, i.e. per
 * WEEKLY_UPDATE_UNREVIEWED item. A team's other attention reasons (missing update, outstanding revision, project
 * decisions) are not review obligations of the faculty member and are never counted here, so a team with several
 * attention reasons is never double-counted.
 */
export const pendingReviewCount = (items: Pick<AttentionItem, 'code'>[]) => items.filter((i) => i.code === 'WEEKLY_UPDATE_UNREVIEWED').length;

export type AttentionCode =
  | 'NO_PROJECT'
  | 'PROJECT_AWAITING_DECISION'
  | 'PROJECT_AWAITING_START'
  | 'COMMUNITY_MISSING'
  | 'WEEKLY_UPDATE_MISSING'
  | 'WEEKLY_UPDATE_UNREVIEWED'
  | 'WEEKLY_REVISION_OUTSTANDING';

export interface AttentionItem {
  code: AttentionCode;
  message: string;
  /** Set for items about one week / weekly update, so the UI can link to it. */
  weekNumber?: number;
  weeklyUpdateId?: string;
  /** Date the condition arose from, where one exists (submission time, week end). */
  since?: Date;
}

export interface AttentionInput {
  now: Date;
  project: { status: ProjectStatus } | null;
  hasCommunity: boolean;
  weeks: WeekFacts[];
  updates: UpdateFacts[];
}

/**
 * The attention rules. Each one is documented in docs/faculty-monitoring.md:
 *  - NO_PROJECT                   the team has not proposed a project.
 *  - PROJECT_AWAITING_DECISION    project is PROPOSED: faculty can approve or reject it.
 *  - PROJECT_AWAITING_START       project is APPROVED: faculty can start it.
 *  - COMMUNITY_MISSING            project is IN_PROGRESS but has no community, which blocks recording visits (COMMUNITY_REQUIRED).
 *  - WEEKLY_UPDATE_MISSING        a week has ended with no submitted update (a draft does not count).
 *  - WEEKLY_UPDATE_UNREVIEWED     the update is SUBMITTED (its current submission is not yet reviewed).
 *  - WEEKLY_REVISION_OUTSTANDING  faculty asked for a revision that has not been resubmitted.
 * No rule exists for field visits: the domain does not require any (docs/field-visits-evidence.md), so none is invented.
 */
export function deriveAttention(input: AttentionInput): AttentionItem[] {
  const { now, project, weeks, updates } = input;
  const items: AttentionItem[] = [];
  if (!project) {
    items.push({ code: 'NO_PROJECT', message: 'The team has not proposed a project yet.' });
  } else {
    if (project.status === 'PROPOSED') items.push({ code: 'PROJECT_AWAITING_DECISION', message: 'The project proposal is waiting for your decision.' });
    if (project.status === 'APPROVED') items.push({ code: 'PROJECT_AWAITING_START', message: 'The project is approved and has not been started.' });
    if (project.status === 'IN_PROGRESS' && !input.hasCommunity) {
      items.push({ code: 'COMMUNITY_MISSING', message: 'No community/NGO is registered, so the team cannot record field visits.' });
    }
  }

  for (const { week, update, progress } of weeklyRows(weeks, updates, now)) {
    if (progress === 'MISSING') {
      items.push({ code: 'WEEKLY_UPDATE_MISSING', message: `No weekly update was submitted for Week ${week.weekNumber}.`, weekNumber: week.weekNumber, since: week.end });
    } else if (progress === 'SUBMITTED') {
      items.push({ code: 'WEEKLY_UPDATE_UNREVIEWED', message: `The update for Week ${week.weekNumber} is waiting for review.`, weekNumber: week.weekNumber, weeklyUpdateId: update!.id, since: update!.submittedAt ?? undefined });
    } else if (progress === 'NEEDS_REVISION') {
      items.push({ code: 'WEEKLY_REVISION_OUTSTANDING', message: `A revision was requested for Week ${week.weekNumber} and has not been resubmitted.`, weekNumber: week.weekNumber, weeklyUpdateId: update!.id });
    }
  }
  return items;
}
