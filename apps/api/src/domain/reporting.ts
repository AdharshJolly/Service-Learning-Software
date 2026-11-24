/**
 * Report snapshot contract and the pure builders that turn already-read rows into it (Milestone I; docs/reporting.md,
 * ADR 19). No HTTP, no database, no clock: `now` is the snapshot's data cutoff and everything is explicitly sorted, so
 * the same rows always produce the same payload. The persisted JSON is schema-versioned (`REPORT_SCHEMA_VERSION`):
 * a future v2 adds a new payload type and a new renderer entry; stored v1 snapshots are never rewritten.
 *
 * Reuse, not duplication: which weekly periods a team owes, where each stands, who needs attention and how a faculty
 * roll-up is summarised all come from ./monitoring and ./faculty-overview, the same functions the dashboards use.
 */
import { summarizeWeekly, weeklyRows, type AttentionCode, type PeriodFacts, type UpdateFacts, type WeeklyProgress, type WeeklySummary } from './monitoring';
import { summarizeOverview, summarizeTeam, type OverviewSummary } from './faculty-overview';
import type { ProjectStatus } from './project-workflow';

/** Bump when the *shape or meaning* of a payload changes; add a new payload type + renderer, keep the old ones. */
export const REPORT_SCHEMA_VERSION = 1;
/** Bump when rendering (layout/wording) changes for the same snapshot. Stored with the report for auditability. */
export const REPORT_RENDERER_VERSION = 1;

export type ReportType = 'TEAM' | 'FACULTY';
export type ReportFormat = 'PDF' | 'PPTX';

export type ReportScope =
  | { kind: 'TEAM'; teamId: string; teamName: string; cycleId: string; cycleName: string | null }
  // facultyId null = every team (admin only). A team belongs to exactly one cycle, so a TEAM report already is a
  // "team + reporting cycle" report; the cycle is recorded in the scope rather than inventing a second scope type.
  | { kind: 'FACULTY'; facultyId: string | null; facultyName: string | null };

export interface ReportSnapshotMeta<K extends ReportType, P> {
  reportId: string;
  reportType: K;
  scope: ReportScope;
  /** ISO-8601 instant at which generation was requested/started. */
  generatedAt: string;
  /** Who asked. Admin accounts have no profile name; they are shown by role only (their user id is kept in the database row). */
  generatedBy: { role: 'FACULTY' | 'ADMIN'; name: string };
  /** ISO-8601 instant of the database snapshot the payload was read under (see docs/reporting.md for what that guarantees). */
  dataCutoff: string;
  schemaVersion: 1;
  payload: P;
}

export interface TeamReportPayloadV1 {
  kind: 'TEAM';
  team: { name: string; createdAt: string; cycle: { name: string; academicYear: string; department: string; startDate: string; endDate: string } | null };
  members: { name: string; rollNumber: string; className: string | null; isLeader: boolean }[];
  faculty: { name: string; department: string | null }[];
  project: {
    title: string; description: string; status: ProjectStatus; feedback: string | null; createdAt: string; updatedAt: string;
    history: { fromStatus: ProjectStatus | null; toStatus: ProjectStatus; comment: string | null; at: string }[];
  } | null;
  community: { name: string; contactInfo: string | null; location: string | null } | null;
  weekly: { summary: WeeklySummary; periods: WeeklyPeriodV1[] };
  fieldWork: { visitCount: number; evidenceCount: number; visits: FieldVisitV1[] };
}

export interface WeeklyPeriodV1 {
  weekNumber: string;
  startDate: string;
  endDate: string;
  periodStatus: PeriodFacts['status'];
  progress: WeeklyProgress;
  /** null = the team has no update row. A DRAFT is present with its status only: draft text is the team's private working copy. */
  update: {
    status: UpdateFacts['status']; submittedAt: string | null;
    content: { summary: string; workCompleted: string; challenges: string | null; nextSteps: string } | null;
  } | null;
  review: { remarks: string; reviewedAt: string; reviewerName: string } | null;
}

export interface FieldVisitV1 {
  title: string; visitedAt: string; purpose: string; outcome: string | null; recordedBy: string | null;
  evidence: EvidenceV1[];
}

/** Metadata only (ADR 19): never bytes, storage keys or content hashes. Coordinates are client-asserted and unverified. */
export interface EvidenceV1 {
  fileName: string; type: 'PHOTO' | 'DOCUMENT'; mimeType: string; sizeBytes: number; caption: string | null;
  capturedAt: string | null; uploadedAt: string;
  location: { latitude: number; longitude: number; source: 'DEVICE' | 'MANUAL' } | null;
}

export interface FacultyReportPayloadV1 {
  kind: 'FACULTY';
  faculty: { name: string; department: string | null } | null;
  summary: OverviewSummary;
  teams: {
    name: string; cycleName: string | null; project: { title: string; status: ProjectStatus } | null; hasCommunity: boolean;
    weekly: WeeklySummary; pendingReviews: number; attention: { code: AttentionCode; weekNumber: string | null }[];
    visitCount: number; evidenceCount: number;
  }[];
}

export type TeamReportSnapshot = ReportSnapshotMeta<'TEAM', TeamReportPayloadV1>;
export type FacultyReportSnapshot = ReportSnapshotMeta<'FACULTY', FacultyReportPayloadV1>;
export type ReportSnapshot = TeamReportSnapshot | FacultyReportSnapshot;

// ---------------------------------------------------------------------------------------------------------------------
// Deterministic ordering helpers: plain code-unit comparison (no locale/ICU dependence).
// ---------------------------------------------------------------------------------------------------------------------
const cmp = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);
const iso = (d: Date) => d.toISOString();
const isoOrNull = (d: Date | null | undefined) => (d ? d.toISOString() : null);

// ---------------------------------------------------------------------------------------------------------------------
// Team report
// ---------------------------------------------------------------------------------------------------------------------
export interface TeamReportInput {
  /** The data cutoff: weekly progress ("missing", "not started") is judged as of this instant, never the wall clock. */
  now: Date;
  team: { name: string; createdAt: Date; leaderId: string | null };
  cycle: { name: string; academicYear: string; department: string; startDate: Date; endDate: Date } | null;
  members: { id: string; name: string; rollNumber: string; className: string | null }[];
  faculty: { id: string; name: string; department: string | null }[];
  project: { title: string; description: string; status: ProjectStatus; feedback: string | null; createdAt: Date; updatedAt: Date } | null;
  history: { fromStatus: ProjectStatus | null; toStatus: ProjectStatus; comment: string | null; createdAt: Date; id: string }[];
  community: { name: string; contactInfo: string | null; location: string | null } | null;
  periods: (PeriodFacts & { id: string })[];
  updates: { id: string; reportingPeriodId: string; status: UpdateFacts['status']; submittedAt: Date | null; summary: string; workCompleted: string; challenges: string | null; nextSteps: string }[];
  reviews: { id: string; weeklyUpdateId: string; remarks: string; reviewedAt: Date; reviewerName: string }[];
  visits: { id: string; title: string; visitedAt: Date; purpose: string; outcome: string | null; createdAt: Date; createdByName: string | null }[];
  evidence: {
    id: string; visitId: string; fileName: string; type: 'PHOTO' | 'DOCUMENT'; mimeType: string; sizeBytes: number; caption: string | null;
    capturedAt: Date | null; createdAt: Date; latitude: number | null; longitude: number | null; locationSource: 'DEVICE' | 'MANUAL' | null; deletedAt: Date | null;
  }[];
}

export function buildTeamPayload(input: TeamReportInput): TeamReportPayloadV1 {
  const { now } = input;

  // Weekly progress: exactly the periods the monitoring rules say the team owes (weeklyRows), oldest first.
  const rows = weeklyRows(input.periods, input.updates, input.team.createdAt, now)
    .sort((a, b) => a.period.startDate.getTime() - b.period.startDate.getTime() || cmp(a.period.weekNumber, b.period.weekNumber) || cmp(a.period.id, b.period.id));
  const updateById = new Map(input.updates.map((u) => [u.id, u]));
  // Newest review wins, as in the monitoring view; id breaks timestamp ties so the choice is deterministic.
  const latestReview = new Map<string, TeamReportInput['reviews'][number]>();
  for (const r of [...input.reviews].sort((a, b) => b.reviewedAt.getTime() - a.reviewedAt.getTime() || cmp(b.id, a.id))) {
    if (!latestReview.has(r.weeklyUpdateId)) latestReview.set(r.weeklyUpdateId, r);
  }
  const periods: WeeklyPeriodV1[] = rows.map(({ period, update, progress }) => {
    const full = update ? updateById.get(update.id) : undefined;
    const review = full ? latestReview.get(full.id) : undefined;
    return {
      weekNumber: period.weekNumber, startDate: iso(period.startDate), endDate: iso(period.endDate), periodStatus: period.status, progress,
      update: full ? {
        status: full.status,
        // A draft has no "submitted" moment worth reporting and its text is private to the team.
        submittedAt: full.status === 'DRAFT' ? null : isoOrNull(full.submittedAt),
        content: full.status === 'DRAFT' ? null : { summary: full.summary, workCompleted: full.workCompleted, challenges: full.challenges, nextSteps: full.nextSteps },
      } : null,
      // A review belongs to the submission it answered: once the team resubmits (SUBMITTED) the old remarks no longer describe the current text.
      review: review && full && (full.status === 'REVIEWED' || full.status === 'NEEDS_REVISION') ? { remarks: review.remarks, reviewedAt: iso(review.reviewedAt), reviewerName: review.reviewerName } : null,
    };
  });

  // Field work. Soft-deleted evidence is gone from the report (it is retained in the database for audit only).
  const liveEvidence = input.evidence.filter((e) => e.deletedAt === null);
  const evidenceByVisit = new Map<string, EvidenceV1[]>();
  for (const e of [...liveEvidence].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || cmp(a.fileName, b.fileName) || cmp(a.id, b.id))) {
    const item: EvidenceV1 = {
      fileName: e.fileName, type: e.type, mimeType: e.mimeType, sizeBytes: e.sizeBytes, caption: e.caption,
      capturedAt: isoOrNull(e.capturedAt), uploadedAt: iso(e.createdAt),
      location: e.latitude !== null && e.longitude !== null && e.locationSource ? { latitude: e.latitude, longitude: e.longitude, source: e.locationSource } : null,
    };
    evidenceByVisit.set(e.visitId, [...(evidenceByVisit.get(e.visitId) ?? []), item]);
  }
  const visits: FieldVisitV1[] = [...input.visits]
    .sort((a, b) => a.visitedAt.getTime() - b.visitedAt.getTime() || a.createdAt.getTime() - b.createdAt.getTime() || cmp(a.title, b.title) || cmp(a.id, b.id))
    .map((v) => ({ title: v.title, visitedAt: iso(v.visitedAt), purpose: v.purpose, outcome: v.outcome, recordedBy: v.createdByName, evidence: evidenceByVisit.get(v.id) ?? [] }));

  return {
    kind: 'TEAM',
    team: {
      name: input.team.name, createdAt: iso(input.team.createdAt),
      cycle: input.cycle ? { name: input.cycle.name, academicYear: input.cycle.academicYear, department: input.cycle.department, startDate: iso(input.cycle.startDate), endDate: iso(input.cycle.endDate) } : null,
    },
    members: [...input.members].sort((a, b) => cmp(a.name, b.name) || cmp(a.rollNumber, b.rollNumber))
      .map((m) => ({ name: m.name, rollNumber: m.rollNumber, className: m.className, isLeader: m.id === input.team.leaderId })),
    faculty: [...input.faculty].sort((a, b) => cmp(a.name, b.name) || cmp(a.id, b.id)).map((f) => ({ name: f.name, department: f.department })),
    project: input.project ? {
      title: input.project.title, description: input.project.description, status: input.project.status, feedback: input.project.feedback,
      createdAt: iso(input.project.createdAt), updatedAt: iso(input.project.updatedAt),
      history: [...input.history].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || cmp(a.id, b.id))
        .map((h) => ({ fromStatus: h.fromStatus, toStatus: h.toStatus, comment: h.comment, at: iso(h.createdAt) })),
    } : null,
    community: input.community ? { name: input.community.name, contactInfo: input.community.contactInfo, location: input.community.location } : null,
    weekly: { summary: summarizeWeekly(rows), periods },
    fieldWork: { visitCount: visits.length, evidenceCount: liveEvidence.length, visits },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Faculty report
// ---------------------------------------------------------------------------------------------------------------------
export interface FacultyReportInput {
  now: Date;
  faculty: { name: string; department: string | null } | null;
  teams: {
    id: string; name: string; createdAt: Date; cycle: { id: string; name: string } | null;
    project: { id: string; title: string; status: ProjectStatus } | null; hasCommunity: boolean;
    periods: (PeriodFacts & { id: string })[];
    updates: { id: string; reportingPeriodId: string; status: UpdateFacts['status']; submittedAt: Date | null }[];
    visitCount: number; evidenceCount: number;
  }[];
}

export function buildFacultyPayload(input: FacultyReportInput): FacultyReportPayloadV1 {
  const teams = [...input.teams].sort((a, b) => cmp(a.name, b.name) || cmp(a.id, b.id));
  const overviews = teams.map((t) => summarizeTeam({
    now: input.now, teamCreatedAt: t.createdAt, teamId: t.id, name: t.name, cycle: t.cycle, project: t.project, hasCommunity: t.hasCommunity,
    periods: t.periods, updates: t.updates, lastActivityAt: null,
  }));
  return {
    kind: 'FACULTY',
    faculty: input.faculty,
    summary: summarizeOverview(overviews),
    teams: teams.map((t, i) => {
      const o = overviews[i]!;
      const weekOf = new Map(t.periods.map((p) => [p.id, p.weekNumber]));
      return {
        name: t.name, cycleName: t.cycle?.name ?? null, project: t.project ? { title: t.project.title, status: t.project.status } : null,
        hasCommunity: t.hasCommunity, weekly: o.weekly, pendingReviews: o.pendingReviews,
        attention: o.attention.map((a) => ({ code: a.code, weekNumber: a.reportingPeriodId ? weekOf.get(a.reportingPeriodId) ?? null : null })),
        visitCount: t.visitCount, evidenceCount: t.evidenceCount,
      };
    }),
  };
}
