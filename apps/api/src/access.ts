import { schema, eq, and } from '@service-learning/db';
import { db } from './db';
import { HttpError } from './errors';
import type { UserRow } from './sessions';

/**
 * Where a relationship check reads. Defaults to the shared pool; a caller that decides authorization for a write passes its
 * own transaction so the decision observes the same snapshot (and lock wait) as the write (audit F4).
 */
type Reader = Pick<typeof db, 'select'>;

/**
 * Resource-relationship checks. Every handler that takes a team/project identifier goes through
 * these so ownership is decided server-side, from the session user, in one place.
 *
 * Existence policy (see docs/architecture-security.md): for non-admins a resource that does not
 * exist and a resource they are not related to are indistinguishable (both 403 FORBIDDEN), so
 * identifiers cannot be probed. Admins see everything and get a real 404.
 */

export async function isTeamMember(userId: string, teamId: string, reader: Reader = db): Promise<boolean> {
  const rows = await reader.select({ studentId: schema.teamMembers.studentId })
    .from(schema.teamMembers)
    .innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
    .where(and(eq(schema.teamMembers.teamId, teamId), eq(schema.studentProfiles.userId, userId)))
    .limit(1);
  return rows.length > 0;
}

export async function isAssignedFaculty(userId: string, teamId: string, reader: Reader = db): Promise<boolean> {
  const rows = await reader.select({ facultyId: schema.facultyAssignments.facultyId })
    .from(schema.facultyAssignments)
    .innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
    .where(and(eq(schema.facultyAssignments.teamId, teamId), eq(schema.facultyProfiles.userId, userId)))
    .limit(1);
  return rows.length > 0;
}

/** Relationship of the session user to a team: member (student), assigned (faculty), or admin. */
export async function isRelatedToTeam(user: UserRow, teamId: string, reader: Reader = db): Promise<boolean> {
  if (user.role === 'ADMIN') return true;
  if (user.role === 'STUDENT') return isTeamMember(user.id, teamId, reader);
  return isAssignedFaculty(user.id, teamId, reader);
}

export async function requireTeamAccess(user: UserRow, teamId: string, reader: Reader = db): Promise<void> {
  if (!(await isRelatedToTeam(user, teamId, reader))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
}

/**
 * Cycles the caller may see: admins all (null = unrestricted); students the cycles of the teams they
 * belong to; faculty the cycles of the teams they are assigned to. Cycle visibility is derived from
 * team relationships only (docs/architecture-security.md), so collection endpoints cannot be used to
 * enumerate unrelated institutional data.
 */
export async function visibleCycleIds(user: UserRow): Promise<string[] | null> {
  if (user.role === 'ADMIN') return null;
  const rows = user.role === 'STUDENT'
    ? await db.selectDistinct({ cycleId: schema.teams.cycleId })
        .from(schema.teamMembers)
        .innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
        .innerJoin(schema.teams, eq(schema.teamMembers.teamId, schema.teams.id))
        .where(eq(schema.studentProfiles.userId, user.id))
    : await db.selectDistinct({ cycleId: schema.teams.cycleId })
        .from(schema.facultyAssignments)
        .innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
        .innerJoin(schema.teams, eq(schema.facultyAssignments.teamId, schema.teams.id))
        .where(eq(schema.facultyProfiles.userId, user.id));
  return rows.map((r) => r.cycleId);
}

export type ProjectRow = typeof schema.projects.$inferSelect;

/** Load a project and the actor's relationship to its team. Throws the uniform error otherwise. */
export async function loadProjectForActor(user: UserRow, projectId: string): Promise<{ project: ProjectRow; related: boolean }> {
  const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
  if (!project) {
    throw user.role === 'ADMIN' ? new HttpError(404, 'Project not found', 'NOT_FOUND') : new HttpError(403, 'Forbidden', 'FORBIDDEN');
  }
  return { project, related: await isRelatedToTeam(user, project.teamId) };
}
