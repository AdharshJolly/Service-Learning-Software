/**
 * Faculty monitoring rules (Milestone G; docs/faculty-monitoring.md). Pure and deterministic: no HTTP, no
 * database, no clock except the `now` the caller passes in. Every attention item is derived from structured
 * data by one of the documented rules below; there is no scoring and nothing subjective.
 */
import type { ProjectStatus } from './project-workflow';

export type UpdateStatus = 'DRAFT' | 'SUBMITTED' | 'REVIEWED' | 'NEEDS_REVISION';
export type PeriodStatus = 'DRAFT' | 'OPEN' | 'CLOSED';

export interface PeriodFacts { id: string; weekNumber: string; startDate: Date; endDate: Date; status: PeriodStatus }
export interface UpdateFacts { id: string; reportingPeriodId: string; status: UpdateStatus; submittedAt: Date | null }

/** What the team has done for one reporting period, as faculty should read it. */
export type WeeklyProgress = 'NOT_STARTED' | 'DRAFT' | 'SUBMITTED' | 'REVIEWED' | 'NEEDS_REVISION' | 'MISSING';

/** A period is over once it is CLOSED or its end date has passed. */
export const isPeriodOver = (p: Pick<PeriodFacts, 'status' | 'endDate'>, now: Date) => p.status === 'CLOSED' || p.endDate.getTime() < now.getTime();

/**
 * Periods the team is expected to report on: not DRAFT (not yet in effect) and not already over before the team
 * existed (a team created mid-cycle owes nothing for earlier weeks) — unless it did report on them anyway.
 */
export function isExpectedPeriod(p: PeriodFacts, teamCreatedAt: Date, hasUpdate: boolean): boolean {
  if (p.status === 'DRAFT') return false;
  return hasUpdate || p.endDate.getTime() >= teamCreatedAt.getTime();
}

export function weeklyProgress(period: PeriodFacts, update: UpdateFacts | undefined, now: Date): WeeklyProgress {
  const over = isPeriodOver(period, now);
  if (!update) return over ? 'MISSING' : 'NOT_STARTED';
  // A draft is private to the team: it counts as "nothing submitted" once the period is over.
  if (update.status === 'DRAFT') return over ? 'MISSING' : 'DRAFT';
  return update.status;
}

/** One expected reporting period with the team's update for it (if any) and what that amounts to. */
export interface WeeklyRow { period: PeriodFacts; update: UpdateFacts | undefined; progress: WeeklyProgress }

/**
 * The single definition of "which periods does this team owe, and where does each stand". Order follows `periods`.
 * Used by the team monitoring view, the attention rules and the faculty overview, so they cannot disagree.
 */
export function weeklyRows(periods: PeriodFacts[], updates: UpdateFacts[], teamCreatedAt: Date, now: Date): WeeklyRow[] {
  const byPeriod = new Map(updates.map((u) => [u.reportingPeriodId, u]));
  return periods
    .filter((p) => isExpectedPeriod(p, teamCreatedAt, byPeriod.has(p.id)))
    .map((period) => {
      const update = byPeriod.get(period.id);
      return { period, update, progress: weeklyProgress(period, update, now) };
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
  /** Set for items about one reporting period / weekly update, so the UI can link to it. */
  reportingPeriodId?: string;
  weeklyUpdateId?: string;
  /** Date the condition arose from, where one exists (submission time, period end). */
  since?: Date;
}

export interface AttentionInput {
  now: Date;
  teamCreatedAt: Date;
  project: { status: ProjectStatus } | null;
  hasCommunity: boolean;
  periods: PeriodFacts[];
  updates: UpdateFacts[];
}

/**
 * The attention rules. Each one is documented in docs/faculty-monitoring.md:
 *  - NO_PROJECT                   the team has not proposed a project.
 *  - PROJECT_AWAITING_DECISION    project is PROPOSED: faculty can approve or reject it.
 *  - PROJECT_AWAITING_START       project is APPROVED: faculty can start it.
 *  - COMMUNITY_MISSING            project is IN_PROGRESS but has no community, which blocks recording visits (COMMUNITY_REQUIRED).
 *  - WEEKLY_UPDATE_MISSING        an expected period is over and has no submitted update.
 *  - WEEKLY_UPDATE_UNREVIEWED     the update is SUBMITTED (its current submission is not yet reviewed).
 *  - WEEKLY_REVISION_OUTSTANDING  faculty asked for a revision that has not been resubmitted.
 * No rule exists for field visits: the domain does not require any (docs/field-visits-evidence.md), so none is invented.
 */
export function deriveAttention(input: AttentionInput): AttentionItem[] {
  const { now, project, periods, updates } = input;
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

  for (const { period, update, progress } of weeklyRows(periods, updates, input.teamCreatedAt, now)) {
    if (progress === 'MISSING') {
      items.push({ code: 'WEEKLY_UPDATE_MISSING', message: `No weekly update was submitted for ${period.weekNumber}.`, reportingPeriodId: period.id, since: period.endDate });
    } else if (progress === 'SUBMITTED') {
      items.push({ code: 'WEEKLY_UPDATE_UNREVIEWED', message: `The update for ${period.weekNumber} is waiting for review.`, reportingPeriodId: period.id, weeklyUpdateId: update!.id, since: update!.submittedAt ?? undefined });
    } else if (progress === 'NEEDS_REVISION') {
      items.push({ code: 'WEEKLY_REVISION_OUTSTANDING', message: `A revision was requested for ${period.weekNumber} and has not been resubmitted.`, reportingPeriodId: period.id, weeklyUpdateId: update!.id });
    }
  }
  return items;
}
