/**
 * Faculty-wide overview aggregation (Milestone H; docs/faculty-overview.md). Pure and deterministic. It contains no
 * attention rules of its own: every team's attention list comes from `deriveAttention` in ./monitoring, the same
 * function the team monitoring view uses, and review counting comes from `pendingReviewCount` there.
 */
import {
  deriveAttention, pendingReviewCount, summarizeWeekly, weeklyRows,
  type AttentionInput, type AttentionItem, type WeeklySummary,
} from './monitoring';
import type { ProjectStatus } from './project-workflow';

export interface TeamOverview {
  teamId: string;
  name: string;
  cycle: { id: string; name: string } | null;
  project: { id: string; title: string; status: ProjectStatus } | null;
  hasCommunity: boolean;
  weekly: WeeklySummary;
  /** Submitted weekly updates awaiting this faculty member's review. */
  pendingReviews: number;
  attention: AttentionItem[];
  /** Latest non-draft activity we can see for the team, or null. Drafts never contribute (they are private). */
  lastActivityAt: Date | null;
}

export interface TeamOverviewInput extends AttentionInput {
  teamId: string;
  name: string;
  cycle: { id: string; name: string } | null;
  project: { id: string; title: string; status: ProjectStatus } | null;
  lastActivityAt: Date | null;
}

export function summarizeTeam(input: TeamOverviewInput): TeamOverview {
  const attention = deriveAttention(input);
  return {
    teamId: input.teamId, name: input.name, cycle: input.cycle, project: input.project, hasCommunity: input.hasCommunity,
    weekly: summarizeWeekly(weeklyRows(input.periods, input.updates, input.teamCreatedAt, input.now)),
    pendingReviews: pendingReviewCount(attention),
    attention,
    lastActivityAt: input.lastActivityAt,
  };
}

export interface OverviewSummary {
  totalTeams: number;
  /** Teams whose project is IN_PROGRESS. */
  activeProjects: number;
  /** Teams without an IN_PROGRESS project (none proposed, proposed, approved, completed or rejected). */
  teamsWithoutActiveProject: number;
  /** Teams whose project is PROPOSED and waits for a decision. */
  awaitingProjectDecision: number;
  /** Teams missing project or community setup (NO_PROJECT / COMMUNITY_MISSING). */
  setupIncomplete: number;
  /** Total submitted-but-unreviewed weekly updates (one per update; see pendingReviewCount). */
  pendingReviews: number;
  teamsWithPendingReviews: number;
  /** Teams waiting on a revision the team has not resubmitted. */
  teamsNeedingRevisionFollowUp: number;
  /** Teams with at least one attention item (each team counted once however many reasons it has). */
  teamsNeedingAttention: number;
}

export function summarizeOverview(teams: TeamOverview[]): OverviewSummary {
  const has = (t: TeamOverview, ...codes: AttentionItem['code'][]) => t.attention.some((a) => codes.includes(a.code));
  return {
    totalTeams: teams.length,
    activeProjects: teams.filter((t) => t.project?.status === 'IN_PROGRESS').length,
    teamsWithoutActiveProject: teams.filter((t) => t.project?.status !== 'IN_PROGRESS').length,
    awaitingProjectDecision: teams.filter((t) => has(t, 'PROJECT_AWAITING_DECISION')).length,
    setupIncomplete: teams.filter((t) => has(t, 'NO_PROJECT', 'COMMUNITY_MISSING')).length,
    pendingReviews: teams.reduce((n, t) => n + t.pendingReviews, 0),
    teamsWithPendingReviews: teams.filter((t) => t.pendingReviews > 0).length,
    teamsNeedingRevisionFollowUp: teams.filter((t) => has(t, 'WEEKLY_REVISION_OUTSTANDING')).length,
    teamsNeedingAttention: teams.filter((t) => t.attention.length > 0).length,
  };
}

/** Teams with something to act on first: more attention items first, then name, so the order is stable. */
export const byAttention = (a: TeamOverview, b: TeamOverview) => b.attention.length - a.attention.length || a.name.localeCompare(b.name);
