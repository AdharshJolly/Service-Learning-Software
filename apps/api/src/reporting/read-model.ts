/**
 * Authorized report read model (Milestone I; docs/reporting.md, ADR 19). Every function here takes the *snapshot
 * transaction* and an already-authorized scope; it reads, it never writes. Query shape (no N+1; the number of queries
 * does not grow with the data):
 *   TEAM    : 1 team row, then three concurrent rounds keyed only by that team (5: cycle, members, faculty, project,
 *             updates), (4: reviews by update ids, community, status history, visits) and (1: live evidence by visit ids).
 * Soft-deleted evidence is excluded in SQL here *and* again by the pure builder (defence in depth).
 */
import { schema, eq, and, inArray, isNull, sql } from '@service-learning/db';
import type { db } from '../db';
import type { TeamReportInput } from '../domain/reporting';
import { weeksFor } from '../domain/weeks';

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

  const [[cycle], members, faculty, [project], updates] = await Promise.all([
    tx.select().from(schema.serviceLearningCycles).where(eq(schema.serviceLearningCycles.id, team.cycleId)).limit(1),
    tx.select({ id: schema.studentProfiles.id, name: schema.studentProfiles.name, rollNumber: schema.studentProfiles.rollNumber, className: schema.studentProfiles.section })
      .from(schema.teamMembers).innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
      .where(eq(schema.teamMembers.teamId, team.id)),
    tx.select({ id: schema.facultyProfiles.id, name: schema.facultyProfiles.name, department: schema.facultyProfiles.department })
      .from(schema.facultyAssignments).innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
      .where(eq(schema.facultyAssignments.teamId, team.id)),
    tx.select().from(schema.projects).where(eq(schema.projects.teamId, team.id)).limit(1),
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
      weeks: weeksFor(project?.startedAt ?? null, project?.completedAt ?? null, now),
      updates: updates.map((u) => ({ id: u.id, weekNumber: u.weekNumber, status: u.status, submittedAt: u.submittedAt, summary: u.summary, workCompleted: u.workCompleted, challenges: u.challenges, nextSteps: u.nextSteps })),
      reviews, visits, evidence,
    },
  };
}
