import { schema, eq, and, inArray } from '@service-learning/db';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { assertTeamHasRoom } from '../accounts/settings';
import { recordAudit } from '../accounts/audit';
import type { Tx } from '../accounts/tx';

/**
 * Admin-only roster changes. Every change runs in one transaction under the team row lock(s), enforces the maximum team
 * size (409 TEAM_FULL) and writes an audit row that commits or rolls back with it.
 */

type TeamRow = typeof schema.teams.$inferSelect;

/** Locks the team row and rejects unknown teams and completed cycles (members cannot be added to a finished cycle). */
export async function lockTeamForAdd(tx: Tx, teamId: string): Promise<TeamRow> {
  const [team] = await tx.select().from(schema.teams).where(eq(schema.teams.id, teamId)).for('update');
  if (!team) throw new HttpError(404, 'Team not found', 'TEAM_NOT_FOUND');
  if (team.archivedAt) throw new HttpError(409, 'This team is archived; restore it before adding members', 'TEAM_ARCHIVED');
  const [cycle] = await tx.select({ status: schema.serviceLearningCycles.status }).from(schema.serviceLearningCycles).where(eq(schema.serviceLearningCycles.id, team.cycleId));
  if (cycle?.status === 'COMPLETED') throw new HttpError(409, 'This cycle is completed; its teams cannot gain members', 'CYCLE_COMPLETED');
  return team;
}

/** Adds an existing student to a locked team. The caller has locked the team and verified the student is free. */
export async function addMemberTx(tx: Tx, team: TeamRow, studentId: string, actorUserId: string, targetUserId: string, action: 'TEAM_MEMBER_ADDED' | 'TEAM_MEMBER_MOVED' = 'TEAM_MEMBER_ADDED', metadata: Record<string, unknown> = {}) {
  await assertTeamHasRoom(tx, team.id);
  await tx.insert(schema.teamMembers).values({ teamId: team.id, studentId });
  await recordAudit(tx, { actorUserId, action, targetUserId, teamId: team.id, metadata: { studentId, ...metadata } });
}

async function loadStudent(tx: Tx, studentId: string) {
  const [s] = await tx.select().from(schema.studentProfiles).where(eq(schema.studentProfiles.id, studentId));
  if (!s) throw new HttpError(404, 'Student not found', 'STUDENT_NOT_FOUND');
  return s;
}

export function addTeamMember(actorUserId: string, teamId: string, studentId: string) {
  return db.transaction(async (tx) => {
    const team = await lockTeamForAdd(tx, teamId);
    const student = await loadStudent(tx, studentId);
    const [existing] = await tx.select().from(schema.teamMembers).where(eq(schema.teamMembers.studentId, studentId));
    if (existing) {
      throw new HttpError(409, existing.teamId === teamId ? 'Student is already in this team' : 'Student is already in another team; move them instead', 'STUDENT_ALREADY_ASSIGNED');
    }
    await addMemberTx(tx, team, studentId, actorUserId, student.userId);
    return { teamId, studentId };
  });
}

export function removeTeamMember(actorUserId: string, teamId: string, studentId: string) {
  return db.transaction(async (tx) => {
    const [team] = await tx.select().from(schema.teams).where(eq(schema.teams.id, teamId)).for('update');
    if (!team) throw new HttpError(404, 'Team not found', 'TEAM_NOT_FOUND');
    const student = await loadStudent(tx, studentId);
    const removed = await tx.delete(schema.teamMembers)
      .where(and(eq(schema.teamMembers.teamId, teamId), eq(schema.teamMembers.studentId, studentId)))
      .returning({ studentId: schema.teamMembers.studentId });
    if (removed.length === 0) throw new HttpError(404, 'Student is not in this team', 'NOT_A_MEMBER');
    if (team.leaderId === studentId) await tx.update(schema.teams).set({ leaderId: null }).where(eq(schema.teams.id, teamId));
    await recordAudit(tx, { actorUserId, action: 'TEAM_MEMBER_REMOVED', targetUserId: student.userId, teamId, metadata: { studentId } });
    return { teamId, studentId };
  });
}

/** Moves a student between two teams inside the caller's transaction. Locks both teams in id order so concurrent moves cannot deadlock. */
export async function moveMemberTx(tx: Tx, actorUserId: string, fromTeamId: string, studentId: string, toTeamId: string, metadata: Record<string, unknown> = {}) {
  if (fromTeamId === toTeamId) throw new HttpError(400, 'Choose a different team', 'SAME_TEAM');
  const locked = await tx.select().from(schema.teams).where(inArray(schema.teams.id, [fromTeamId, toTeamId])).orderBy(schema.teams.id).for('update');
  const from = locked.find((t) => t.id === fromTeamId);
  const to = locked.find((t) => t.id === toTeamId);
  if (!from || !to) throw new HttpError(404, 'Team not found', 'TEAM_NOT_FOUND');
  if (from.archivedAt) throw new HttpError(409, 'The source team is archived; restore it before moving members out', 'TEAM_ARCHIVED');
  if (to.archivedAt) throw new HttpError(409, 'The destination team is archived; restore it before moving members in', 'TEAM_ARCHIVED');
  const [cycle] = await tx.select({ status: schema.serviceLearningCycles.status }).from(schema.serviceLearningCycles).where(eq(schema.serviceLearningCycles.id, to.cycleId));
  if (cycle?.status === 'COMPLETED') throw new HttpError(409, 'This cycle is completed; its teams cannot gain members', 'CYCLE_COMPLETED');
  const student = await loadStudent(tx, studentId);
  const [membership] = await tx.select().from(schema.teamMembers).where(eq(schema.teamMembers.studentId, studentId));
  if (membership?.teamId !== fromTeamId) throw new HttpError(404, 'Student is not in this team', 'NOT_A_MEMBER');
  await assertTeamHasRoom(tx, toTeamId);
  await tx.delete(schema.teamMembers).where(eq(schema.teamMembers.studentId, studentId));
  if (from.leaderId === studentId) await tx.update(schema.teams).set({ leaderId: null }).where(eq(schema.teams.id, fromTeamId));
  await tx.insert(schema.teamMembers).values({ teamId: toTeamId, studentId });
  await recordAudit(tx, { actorUserId, action: 'TEAM_MEMBER_MOVED', targetUserId: student.userId, teamId: toTeamId, metadata: { studentId, fromTeamId, toTeamId, ...metadata } });
  return { teamId: toTeamId, studentId };
}

/** Moves a student from `fromTeamId` to `toTeamId` (admin action). */
export function moveTeamMember(actorUserId: string, fromTeamId: string, studentId: string, toTeamId: string) {
  if (fromTeamId === toTeamId) return Promise.reject(new HttpError(400, 'Choose a different team', 'SAME_TEAM'));
  return db.transaction((tx) => moveMemberTx(tx, actorUserId, fromTeamId, studentId, toTeamId));
}
