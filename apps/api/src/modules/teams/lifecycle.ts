import { schema, eq } from '@service-learning/db';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { isForeignKeyViolation } from '../../db-errors';
import { recordAudit } from '../accounts/audit';
import type { Tx } from '../accounts/tx';

/**
 * Team archive / restore / delete (ADR 26). Archiving hides a team and closes it to new members; it is reversible.
 * Delete is only for teams with no history: any row that still references the team (project, reports, weekly updates,
 * change requests, ...) makes the database refuse, and that refusal is reported as 409 HAS_HISTORY.
 */

async function lockTeam(tx: Tx, teamId: string) {
  const [team] = await tx.select().from(schema.teams).where(eq(schema.teams.id, teamId)).for('update');
  if (!team) throw new HttpError(404, 'Team not found', 'TEAM_NOT_FOUND');
  return team;
}

export function archiveTeam(actorUserId: string, teamId: string) {
  return db.transaction(async (tx) => {
    const team = await lockTeam(tx, teamId);
    if (team.archivedAt) throw new HttpError(409, 'Team is already archived', 'ALREADY_ARCHIVED');
    const [project] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.teamId, teamId));
    if (project?.status === 'IN_PROGRESS') {
      throw new HttpError(409, 'This team has a project in progress; finish or close it before archiving', 'PROJECT_IN_PROGRESS');
    }
    const archivedAt = new Date();
    await tx.update(schema.teams).set({ archivedAt, archivedBy: actorUserId }).where(eq(schema.teams.id, teamId));
    await recordAudit(tx, { actorUserId, action: 'TEAM_ARCHIVED', teamId, metadata: { name: team.name } });
    return { id: teamId, archivedAt };
  });
}

export function restoreTeam(actorUserId: string, teamId: string) {
  return db.transaction(async (tx) => {
    const team = await lockTeam(tx, teamId);
    if (!team.archivedAt) throw new HttpError(409, 'Team is not archived', 'NOT_ARCHIVED');
    await tx.update(schema.teams).set({ archivedAt: null, archivedBy: null }).where(eq(schema.teams.id, teamId));
    await recordAudit(tx, { actorUserId, action: 'TEAM_RESTORED', teamId, metadata: { name: team.name } });
    return { id: teamId, archivedAt: null };
  });
}

export async function deleteTeam(actorUserId: string, teamId: string) {
  try {
    return await db.transaction(async (tx) => {
      const team = await lockTeam(tx, teamId);
      const members = await tx.select({ studentId: schema.teamMembers.studentId }).from(schema.teamMembers).where(eq(schema.teamMembers.teamId, teamId));
      // Members and faculty links cascade; anything else that references the team raises 23503 and rolls everything back.
      await tx.delete(schema.teams).where(eq(schema.teams.id, teamId));
      await recordAudit(tx, {
        actorUserId, action: 'TEAM_DELETED', teamId,
        metadata: { name: team.name, cycleId: team.cycleId, memberCount: members.length, wasArchived: team.archivedAt !== null },
      });
      return { id: teamId, deleted: true as const };
    });
  } catch (e) {
    if (isForeignKeyViolation(e)) {
      throw new HttpError(409, 'This team has recorded work (project, reports, updates or requests), so it cannot be deleted. Archive it instead.', 'HAS_HISTORY');
    }
    throw e;
  }
}
