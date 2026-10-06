import { schema, eq, and, inArray, isNull, desc, sql } from '@service-learning/db';
import { db } from '../db';
import { visitsWithEvidence } from './field-visits';

/**
 * Faculty monitoring read model (Milestone G; docs/faculty-monitoring.md, ADR 17): the database reads behind
 * GET /api/teams/:id/monitoring. Every function is keyed by an already-verified team/project; authorization, the
 * attention rules and the DTO assembly stay with the caller.
 */

export const RECENT_VISITS = 10;
export const RECENT_ACTIVITY = 15;

type TeamRow = typeof schema.teams.$inferSelect;

export async function findTeam(teamId: string) {
  const [team] = await db.select().from(schema.teams).where(eq(schema.teams.id, teamId)).limit(1);
  return team;
}

/** Team-scoped facts: cycle, members, assigned faculty, project, the cycle's reporting periods and the team's weekly updates. */
export async function loadTeamFacts(team: TeamRow) {
  const [[cycle], members, faculty, [project], periods, updates] = await Promise.all([
    db.select({ id: schema.serviceLearningCycles.id, name: schema.serviceLearningCycles.name, academicYear: schema.serviceLearningCycles.academicYear })
      .from(schema.serviceLearningCycles).where(eq(schema.serviceLearningCycles.id, team.cycleId)).limit(1),
    db.select({ id: schema.studentProfiles.id, name: schema.studentProfiles.name, rollNumber: schema.studentProfiles.rollNumber, programme: schema.studentProfiles.programme })
      .from(schema.teamMembers).innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
      .where(eq(schema.teamMembers.teamId, team.id)).orderBy(schema.studentProfiles.name),
    db.select({ id: schema.facultyProfiles.id, name: schema.facultyProfiles.name, department: schema.facultyProfiles.department })
      .from(schema.facultyAssignments).innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
      .where(eq(schema.facultyAssignments.teamId, team.id)).orderBy(schema.facultyProfiles.name),
    db.select().from(schema.projects).where(eq(schema.projects.teamId, team.id)).limit(1),
    db.select().from(schema.reportingPeriods).where(eq(schema.reportingPeriods.cycleId, team.cycleId)).orderBy(desc(schema.reportingPeriods.startDate)),
    db.select().from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.teamId, team.id)),
  ]);
  return { cycle, members, faculty, project, periods, updates };
}

/** Faculty reviews of the given weekly updates, newest first. */
export async function loadReviews(updateIds: string[]) {
  if (updateIds.length === 0) return [];
  return db.select({
    id: schema.facultyReviews.id, weeklyUpdateId: schema.facultyReviews.weeklyUpdateId, remarks: schema.facultyReviews.remarks,
    reviewedAt: schema.facultyReviews.reviewedAt, reviewerName: schema.facultyProfiles.name,
  }).from(schema.facultyReviews).innerJoin(schema.facultyProfiles, eq(schema.facultyReviews.facultyId, schema.facultyProfiles.id))
    .where(inArray(schema.facultyReviews.weeklyUpdateId, updateIds)).orderBy(desc(schema.facultyReviews.reviewedAt));
}

/** Project-scoped facts: community, status history, field-work counts, recent visits (with evidence) and recent evidence events. */
export async function loadProjectFacts(projectId: string) {
  const [[comm], history, [counts], visits, evidenceEvents] = await Promise.all([
    db.select().from(schema.communities).where(eq(schema.communities.projectId, projectId)).limit(1),
    db.select({ fromStatus: schema.projectStatusHistory.fromStatus, toStatus: schema.projectStatusHistory.toStatus, comment: schema.projectStatusHistory.comment, createdAt: schema.projectStatusHistory.createdAt })
      .from(schema.projectStatusHistory).where(eq(schema.projectStatusHistory.projectId, projectId)).orderBy(desc(schema.projectStatusHistory.createdAt)),
    db.select({
      visits: sql<number>`count(distinct ${schema.fieldVisits.id})::int`,
      evidence: sql<number>`count(${schema.evidence.id})::int`,
      last: sql<Date | null>`max(${schema.fieldVisits.visitedAt})`,
    }).from(schema.fieldVisits)
      .leftJoin(schema.evidence, and(eq(schema.evidence.visitId, schema.fieldVisits.id), isNull(schema.evidence.deletedAt)))
      .where(eq(schema.fieldVisits.projectId, projectId)),
    db.select().from(schema.fieldVisits).where(eq(schema.fieldVisits.projectId, projectId))
      .orderBy(desc(schema.fieldVisits.visitedAt), desc(schema.fieldVisits.createdAt)).limit(RECENT_VISITS),
    db.select({ id: schema.evidence.id, fileName: schema.evidence.fileName, visitId: schema.evidence.visitId, visitTitle: schema.fieldVisits.title, createdAt: schema.evidence.createdAt })
      .from(schema.evidence).innerJoin(schema.fieldVisits, eq(schema.evidence.visitId, schema.fieldVisits.id))
      .where(and(eq(schema.fieldVisits.projectId, projectId), isNull(schema.evidence.deletedAt)))
      .orderBy(desc(schema.evidence.createdAt)).limit(RECENT_ACTIVITY),
  ]);
  return {
    community: comm ?? null,
    history,
    visitCount: counts?.visits ?? 0,
    evidenceCount: counts?.evidence ?? 0,
    lastVisitAt: counts?.last ? new Date(counts.last) : null,
    recentVisits: await visitsWithEvidence(visits),
    evidenceEvents,
  };
}
