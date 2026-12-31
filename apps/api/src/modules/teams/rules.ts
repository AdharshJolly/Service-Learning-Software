import { schema, eq } from '@service-learning/db';
import { HttpError } from '../../errors';
import { recordAudit } from '../accounts/audit';
import type { Tx } from '../accounts/tx';

/** Team rules shared by the forms' API routes and the bulk import. */

/** A completed cycle gets no new teams. The share lock holds off a concurrent cycle switch until the caller commits. */
export async function assertCycleOpen(tx: Tx, cycleId: string): Promise<void> {
  const [cycle] = await tx.select({ status: schema.serviceLearningCycles.status }).from(schema.serviceLearningCycles)
    .where(eq(schema.serviceLearningCycles.id, cycleId)).for('share');
  if (!cycle) throw new HttpError(400, 'Referenced resource does not exist', 'REFERENCE_NOT_FOUND');
  if (cycle.status === 'COMPLETED') throw new HttpError(409, 'This cycle is completed; no teams can be added to it', 'CYCLE_COMPLETED');
}

/**
 * Sets a team's supervisor (null clears it) and audits the change. Keeping the current supervisor is a no-op, so an
 * account deactivated later does not block other edits to the team.
 */
export async function setTeamFaculty(tx: Tx, actorUserId: string, teamId: string, facultyId: string | null, metadata: Record<string, unknown> = {}): Promise<void> {
  const assigned = (await tx.select().from(schema.facultyAssignments).where(eq(schema.facultyAssignments.teamId, teamId)))
    .map((row) => row.facultyId);
  // A given supervisor becomes the only one. Callers that do not mean to change supervisors leave facultyId out.
  if (facultyId ? assigned.length === 1 && assigned[0] === facultyId : assigned.length === 0) return;
  const fromFacultyId = assigned[0] ?? null;

  let targetUserId: string | null = null;
  if (facultyId) {
    // Share lock on the account: a concurrent deactivation waits for this assignment, or is seen by it.
    const [faculty] = await tx.select({ userId: schema.users.id, status: schema.users.status }).from(schema.facultyProfiles)
      .innerJoin(schema.users, eq(schema.users.id, schema.facultyProfiles.userId))
      .where(eq(schema.facultyProfiles.id, facultyId)).for('share');
    if (!faculty) throw new HttpError(400, 'The selected faculty member was not found', 'FACULTY_NOT_FOUND');
    if (faculty.status !== 'ACTIVE') throw new HttpError(409, 'This faculty account is inactive and cannot supervise a team', 'FACULTY_INACTIVE');
    targetUserId = faculty.userId;
  }
  await tx.delete(schema.facultyAssignments).where(eq(schema.facultyAssignments.teamId, teamId));
  if (facultyId) await tx.insert(schema.facultyAssignments).values({ teamId, facultyId });
  await recordAudit(tx, { actorUserId, action: 'TEAM_FACULTY_CHANGED', teamId, targetUserId, metadata: { fromFacultyId, toFacultyId: facultyId, ...(assigned.length > 1 && { removedFacultyIds: assigned }), ...metadata } });
}
