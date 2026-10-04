/**
 * Authorized report read model (Milestone I; docs/reporting.md, ADR 19). Every function here takes the *snapshot
 * transaction* and an already-authorized scope; it reads, it never writes. Query shape (no N+1; the number of queries
 * does not grow with the data):
 *   TEAM    : 1 team row, then three concurrent rounds keyed only by that team (6: cycle, members, faculty, project, periods,
 *             updates), (4: reviews by update ids, community, status history, visits) and (1: live evidence by visit ids).
 *   FACULTY : 1 scope query, then 6 independent queries keyed by the scoped team ids (projects, communities, periods,
 *             updates WITHOUT text, visit counts, evidence counts).
 * Soft-deleted evidence is excluded in SQL here *and* again by the pure builder (defence in depth).
 */
import { schema, eq, and, inArray, isNull, sql } from '@service-learning/db';
import type { db } from '../db';
import type { FacultyReportInput, TeamReportInput } from '../domain/reporting';

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class ScopeGoneError extends Error {
  constructor() { super('Report scope no longer exists'); this.name = 'ScopeGoneError'; }
}

/** The data cutoff: the database clock read by the FIRST statement of the REPEATABLE READ transaction (which is what establishes the snapshot). */
export async function readCutoff(tx: Tx): Promise<Date> {
  const rows = await tx.execute(sql`SELECT clock_timestamp() AS cutoff`);
  return new Date((rows[0] as unknown as { cutoff: Date | string }).cutoff);
}

export async function readTeamReportInput(tx: Tx, teamId: string, now: Date): Promise<{ input: TeamReportInput; cycleId: string; cycleName: string | null; teamName: string }> {
  const [team] = await tx.select().from(schema.teams).where(eq(schema.teams.id, teamId)).limit(1);
  if (!team) throw new ScopeGoneError();

  const [[cycle], members, faculty, [project], periods, updates] = await Promise.all([
    tx.select().from(schema.serviceLearningCycles).where(eq(schema.serviceLearningCycles.id, team.cycleId)).limit(1),
    tx.select({ id: schema.studentProfiles.id, name: schema.studentProfiles.name, rollNumber: schema.studentProfiles.rollNumber, programme: schema.studentProfiles.programme })
      .from(schema.teamMembers).innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
      .where(eq(schema.teamMembers.teamId, team.id)),
    tx.select({ id: schema.facultyProfiles.id, name: schema.facultyProfiles.name, department: schema.facultyProfiles.department })
      .from(schema.facultyAssignments).innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
      .where(eq(schema.facultyAssignments.teamId, team.id)),
    tx.select().from(schema.projects).where(eq(schema.projects.teamId, team.id)).limit(1),
    tx.select().from(schema.reportingPeriods).where(eq(schema.reportingPeriods.cycleId, team.cycleId)),
    tx.select().from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.teamId, team.id)),
  ]);

  const updateIds = updates.map((u) => u.id);
  const projectId = project?.id;
  const [reviews, [community], history, visits] = await Promise.all([
    updateIds.length === 0 ? Promise.resolve([]) : tx.select({
      id: schema.facultyReviews.id, weeklyUpdateId: schema.facultyReviews.weeklyUpdateId, remarks: schema.facultyReviews.remarks,
      reviewedAt: schema.facultyReviews.reviewedAt, reviewerName: schema.facultyProfiles.name,
    }).from(schema.facultyReviews).innerJoin(schema.facultyProfiles, eq(schema.facultyReviews.facultyId, schema.facultyProfiles.id))
      .where(inArray(schema.facultyReviews.weeklyUpdateId, updateIds)),
    projectId ? tx.select().from(schema.communities).where(eq(schema.communities.projectId, projectId)).limit(1) : Promise.resolve([]),
    projectId ? tx.select({ id: schema.projectStatusHistory.id, fromStatus: schema.projectStatusHistory.fromStatus, toStatus: schema.projectStatusHistory.toStatus, comment: schema.projectStatusHistory.comment, createdAt: schema.projectStatusHistory.createdAt })
      .from(schema.projectStatusHistory).where(eq(schema.projectStatusHistory.projectId, projectId)) : Promise.resolve([]),
    projectId ? tx.select({
      id: schema.fieldVisits.id, title: schema.fieldVisits.title, visitedAt: schema.fieldVisits.visitedAt, purpose: schema.fieldVisits.purpose,
      outcome: schema.fieldVisits.outcome, createdAt: schema.fieldVisits.createdAt, createdByName: schema.studentProfiles.name,
    }).from(schema.fieldVisits).innerJoin(schema.studentProfiles, eq(schema.fieldVisits.createdById, schema.studentProfiles.id))
      .where(eq(schema.fieldVisits.projectId, projectId)) : Promise.resolve([]),
  ]);

  const visitIds = visits.map((v) => v.id);
  const evidence = visitIds.length === 0 ? [] : await tx.select({
    id: schema.evidence.id, visitId: schema.evidence.visitId, fileName: schema.evidence.fileName, type: schema.evidence.type, mimeType: schema.evidence.mimeType,
    sizeBytes: schema.evidence.sizeBytes, caption: schema.evidence.caption, capturedAt: schema.evidence.capturedAt, createdAt: schema.evidence.createdAt,
    latitude: schema.evidence.latitude, longitude: schema.evidence.longitude, locationSource: schema.evidence.locationSource, deletedAt: schema.evidence.deletedAt,
  }).from(schema.evidence).where(and(inArray(schema.evidence.visitId, visitIds), isNull(schema.evidence.deletedAt)));

  return {
    cycleId: team.cycleId, cycleName: cycle?.name ?? null, teamName: team.name,
    input: {
      now,
      team: { name: team.name, createdAt: team.createdAt, leaderId: team.leaderId },
      cycle: cycle ? { name: cycle.name, academicYear: cycle.academicYear, department: cycle.department, startDate: cycle.startDate, endDate: cycle.endDate } : null,
      members, faculty,
      project: project ? { title: project.title, description: project.description, status: project.status, feedback: project.feedback, createdAt: project.createdAt, updatedAt: project.updatedAt } : null,
      history: history as TeamReportInput['history'],
      community: community ? { name: community.name, contactInfo: community.contactInfo, location: community.location } : null,
      periods: periods.map((p) => ({ id: p.id, weekNumber: p.weekNumber, startDate: p.startDate, endDate: p.endDate, status: p.status })),
      updates: updates.map((u) => ({ id: u.id, reportingPeriodId: u.reportingPeriodId, status: u.status, submittedAt: u.submittedAt, summary: u.summary, workCompleted: u.workCompleted, challenges: u.challenges, nextSteps: u.nextSteps })),
      reviews, visits, evidence,
    },
  };
}

/** `facultyProfileId` null = every team (admin only; the caller has already decided that). */
export async function readFacultyReportInput(tx: Tx, facultyProfileId: string | null, now: Date): Promise<{ input: FacultyReportInput; facultyName: string | null }> {
  let faculty: FacultyReportInput['faculty'] = null;
  if (facultyProfileId) {
    const [f] = await tx.select({ name: schema.facultyProfiles.name, department: schema.facultyProfiles.department })
      .from(schema.facultyProfiles).where(eq(schema.facultyProfiles.id, facultyProfileId)).limit(1);
    if (!f) throw new ScopeGoneError();
    faculty = f;
  }

  const base = tx.select({ id: schema.teams.id, name: schema.teams.name, createdAt: schema.teams.createdAt, cycleId: schema.teams.cycleId, cycleName: schema.serviceLearningCycles.name })
    .from(schema.teams).innerJoin(schema.serviceLearningCycles, eq(schema.teams.cycleId, schema.serviceLearningCycles.id));
  const teams = facultyProfileId
    ? await base.innerJoin(schema.facultyAssignments, eq(schema.facultyAssignments.teamId, schema.teams.id)).where(eq(schema.facultyAssignments.facultyId, facultyProfileId))
    : await base;

  if (teams.length === 0) return { input: { now, faculty, teams: [] }, facultyName: faculty?.name ?? null };
  const teamIds = teams.map((t) => t.id);
  const cycleIds = [...new Set(teams.map((t) => t.cycleId))];

  const [projects, communities, periods, updates, visitCounts, evidenceCounts] = await Promise.all([
    tx.select({ id: schema.projects.id, teamId: schema.projects.teamId, title: schema.projects.title, status: schema.projects.status })
      .from(schema.projects).where(inArray(schema.projects.teamId, teamIds)),
    tx.select({ teamId: schema.projects.teamId }).from(schema.communities)
      .innerJoin(schema.projects, eq(schema.communities.projectId, schema.projects.id)).where(inArray(schema.projects.teamId, teamIds)),
    tx.select().from(schema.reportingPeriods).where(inArray(schema.reportingPeriods.cycleId, cycleIds)),
    // Deliberately no text columns: the faculty report never needs weekly update content (drafts stay private).
    tx.select({ id: schema.weeklyUpdates.id, teamId: schema.weeklyUpdates.teamId, reportingPeriodId: schema.weeklyUpdates.reportingPeriodId, status: schema.weeklyUpdates.status, submittedAt: schema.weeklyUpdates.submittedAt })
      .from(schema.weeklyUpdates).where(inArray(schema.weeklyUpdates.teamId, teamIds)),
    tx.select({ teamId: schema.projects.teamId, n: sql<number>`count(*)::int` })
      .from(schema.fieldVisits).innerJoin(schema.projects, eq(schema.fieldVisits.projectId, schema.projects.id))
      .where(inArray(schema.projects.teamId, teamIds)).groupBy(schema.projects.teamId),
    tx.select({ teamId: schema.projects.teamId, n: sql<number>`count(*)::int` })
      .from(schema.evidence).innerJoin(schema.fieldVisits, eq(schema.evidence.visitId, schema.fieldVisits.id)).innerJoin(schema.projects, eq(schema.fieldVisits.projectId, schema.projects.id))
      .where(and(inArray(schema.projects.teamId, teamIds), isNull(schema.evidence.deletedAt))).groupBy(schema.projects.teamId),
  ]);

  const projectByTeam = new Map(projects.map((p) => [p.teamId, p]));
  const hasCommunity = new Set(communities.map((c) => c.teamId));
  const visitsByTeam = new Map(visitCounts.map((v) => [v.teamId, v.n]));
  const evidenceByTeam = new Map(evidenceCounts.map((v) => [v.teamId, v.n]));
  const periodsByCycle = new Map<string, FacultyReportInput['teams'][number]['periods']>();
  for (const p of periods) periodsByCycle.set(p.cycleId, [...(periodsByCycle.get(p.cycleId) ?? []), { id: p.id, weekNumber: p.weekNumber, startDate: p.startDate, endDate: p.endDate, status: p.status }]);
  const updatesByTeam = new Map<string, FacultyReportInput['teams'][number]['updates']>();
  for (const u of updates) updatesByTeam.set(u.teamId, [...(updatesByTeam.get(u.teamId) ?? []), { id: u.id, reportingPeriodId: u.reportingPeriodId, status: u.status, submittedAt: u.submittedAt }]);

  return {
    facultyName: faculty?.name ?? null,
    input: {
      now, faculty,
      teams: teams.map((t) => {
        const p = projectByTeam.get(t.id);
        return {
          id: t.id, name: t.name, createdAt: t.createdAt, cycle: { id: t.cycleId, name: t.cycleName },
          project: p ? { id: p.id, title: p.title, status: p.status } : null, hasCommunity: hasCommunity.has(t.id),
          periods: periodsByCycle.get(t.cycleId) ?? [], updates: updatesByTeam.get(t.id) ?? [],
          visitCount: visitsByTeam.get(t.id) ?? 0, evidenceCount: evidenceByTeam.get(t.id) ?? 0,
        };
      }),
    },
  };
}
