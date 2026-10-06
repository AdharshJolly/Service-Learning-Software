import { schema, eq, inArray, sql } from '@service-learning/db';
import { db } from '../db';
import type { UserRow } from '../sessions';

/**
 * Faculty-wide overview read model (Milestone H; docs/faculty-overview.md, ADR 18): the database reads behind
 * GET /api/faculty/overview. Scope comes only from the session user; the query count does not grow with the number of teams.
 */

/** Teams in scope: every team for ADMIN, otherwise the teams assigned to the user's own faculty profile. */
export async function loadScopedTeams(user: UserRow) {
  const base = db.select({ id: schema.teams.id, name: schema.teams.name, createdAt: schema.teams.createdAt, cycleId: schema.teams.cycleId, cycleName: schema.serviceLearningCycles.name })
    .from(schema.teams).innerJoin(schema.serviceLearningCycles, eq(schema.teams.cycleId, schema.serviceLearningCycles.id));
  return user.role === 'ADMIN'
    ? await base
    : await base
      .innerJoin(schema.facultyAssignments, eq(schema.facultyAssignments.teamId, schema.teams.id))
      .innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
      .where(eq(schema.facultyProfiles.userId, user.id));
}

/** Five independent queries keyed by the scoped team/cycle ids, run concurrently. */
export async function loadOverviewFacts(teamIds: string[], cycleIds: string[]) {
  const [projects, communities, periods, updates, visits] = await Promise.all([
    db.select({ id: schema.projects.id, teamId: schema.projects.teamId, title: schema.projects.title, status: schema.projects.status, updatedAt: schema.projects.updatedAt })
      .from(schema.projects).where(inArray(schema.projects.teamId, teamIds)),
    db.select({ teamId: schema.projects.teamId }).from(schema.communities)
      .innerJoin(schema.projects, eq(schema.communities.projectId, schema.projects.id)).where(inArray(schema.projects.teamId, teamIds)),
    db.select().from(schema.reportingPeriods).where(inArray(schema.reportingPeriods.cycleId, cycleIds)),
    // Deliberately no summary/workCompleted/challenges/nextSteps: the overview never needs weekly update text.
    db.select({ id: schema.weeklyUpdates.id, teamId: schema.weeklyUpdates.teamId, reportingPeriodId: schema.weeklyUpdates.reportingPeriodId, status: schema.weeklyUpdates.status, submittedAt: schema.weeklyUpdates.submittedAt, updatedAt: schema.weeklyUpdates.updatedAt })
      .from(schema.weeklyUpdates).where(inArray(schema.weeklyUpdates.teamId, teamIds)),
    db.select({ teamId: schema.projects.teamId, last: sql<Date | null>`max(${schema.fieldVisits.createdAt})` })
      .from(schema.fieldVisits).innerJoin(schema.projects, eq(schema.fieldVisits.projectId, schema.projects.id))
      .where(inArray(schema.projects.teamId, teamIds)).groupBy(schema.projects.teamId),
  ]);
  return { projects, communities, periods, updates, visits };
}
