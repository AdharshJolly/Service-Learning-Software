import { schema, eq, and, desc, inArray, sql, isNull } from '@service-learning/db';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { recordAudit } from '../accounts/audit';
import { describeFill, readTeamSizeSettings } from '../accounts/settings';
import { moveMemberTx } from './members';
import { publishNotifications, recordDirectNotification, type NotificationRow } from '../../notifications/recorder';

/**
 * Team-change requests. A supervising faculty member asks; only an admin decides. Approval performs the move in the same
 * transaction (under both team locks), so a request is never marked approved without the student having moved.
 */

type Status = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

const PENDING_CONFLICT = 'A change request is already pending for this student';

async function facultyProfileId(userId: string): Promise<string> {
  const [fp] = await db.select({ id: schema.facultyProfiles.id }).from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, userId));
  if (!fp) throw new HttpError(403, 'Faculty profile not found', 'FORBIDDEN');
  return fp.id;
}

function isUniqueViolation(e: unknown) {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === '23505' || err?.cause?.code === '23505';
}

export async function createRequest(facultyUserId: string, input: { studentId: string; toTeamId: string; reason: string }) {
  const facultyId = await facultyProfileId(facultyUserId);
  try {
    return await db.transaction(async (tx) => {
      const [membership] = await tx.select().from(schema.teamMembers).where(eq(schema.teamMembers.studentId, input.studentId));
      if (!membership) throw new HttpError(404, 'Student is not in a team', 'NOT_A_MEMBER');
      const [supervises] = await tx.select().from(schema.facultyAssignments)
        .where(and(eq(schema.facultyAssignments.teamId, membership.teamId), eq(schema.facultyAssignments.facultyId, facultyId)));
      if (!supervises) throw new HttpError(403, 'You do not supervise this student\'s team', 'FORBIDDEN');
      if (membership.teamId === input.toTeamId) throw new HttpError(400, 'Choose a different team', 'SAME_TEAM');
      const [source] = await tx.select({ archivedAt: schema.teams.archivedAt }).from(schema.teams).where(eq(schema.teams.id, membership.teamId));
      if (source?.archivedAt) throw new HttpError(409, 'This student\'s team is archived; restore it before requesting a change', 'TEAM_ARCHIVED');
      const [target] = await tx.select().from(schema.teams).where(eq(schema.teams.id, input.toTeamId));
      if (!target) throw new HttpError(404, 'Team not found', 'TEAM_NOT_FOUND');
      if (target.archivedAt) throw new HttpError(409, 'That team is archived and cannot take new members', 'TEAM_ARCHIVED');
      const [pending] = await tx.select({ id: schema.teamChangeRequests.id }).from(schema.teamChangeRequests)
        .where(and(eq(schema.teamChangeRequests.studentId, input.studentId), eq(schema.teamChangeRequests.status, 'PENDING')));
      if (pending) throw new HttpError(409, PENDING_CONFLICT, 'REQUEST_ALREADY_PENDING');
      const [row] = await tx.insert(schema.teamChangeRequests).values({
        studentId: input.studentId, fromTeamId: membership.teamId, toTeamId: input.toTeamId, requestedBy: facultyUserId, reason: input.reason,
      }).returning();
      await recordAudit(tx, { actorUserId: facultyUserId, action: 'TEAM_CHANGE_REQUESTED', teamId: membership.teamId, metadata: { requestId: row!.id, studentId: input.studentId, toTeamId: input.toTeamId } });
      return { request: { id: row!.id, status: row!.status as Status } };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new HttpError(409, PENDING_CONFLICT, 'REQUEST_ALREADY_PENDING');
    throw e;
  }
}

/** Shared row shape for the faculty list and the admin inbox. */
async function describeRows(where: ReturnType<typeof and> | undefined, limit = 200) {
  const rows = await db.select({
    r: schema.teamChangeRequests,
    studentName: schema.studentProfiles.name,
    registerNumber: schema.studentProfiles.rollNumber,
    className: schema.studentProfiles.section,
    requesterName: schema.facultyProfiles.name,
  }).from(schema.teamChangeRequests)
    .innerJoin(schema.studentProfiles, eq(schema.teamChangeRequests.studentId, schema.studentProfiles.id))
    .leftJoin(schema.facultyProfiles, eq(schema.facultyProfiles.userId, schema.teamChangeRequests.requestedBy))
    .where(where).orderBy(desc(schema.teamChangeRequests.createdAt)).limit(limit);
  const teamIds = [...new Set(rows.flatMap((x) => [x.r.fromTeamId, x.r.toTeamId]))];
  const teams = teamIds.length ? await db.select({ id: schema.teams.id, name: schema.teams.name }).from(schema.teams).where(inArray(schema.teams.id, teamIds)) : [];
  const sizes = teamIds.length
    ? await db.select({ teamId: schema.teamMembers.teamId, n: sql<number>`count(*)::int` }).from(schema.teamMembers).where(inArray(schema.teamMembers.teamId, teamIds)).groupBy(schema.teamMembers.teamId)
    : [];
  const settings = await db.transaction((tx) => readTeamSizeSettings(tx));
  const name = new Map(teams.map((t) => [t.id, t.name]));
  const size = new Map(sizes.map((s) => [s.teamId, s.n]));
  return rows.map((x) => ({
    id: x.r.id, status: x.r.status as Status, reason: x.r.reason, decisionNote: x.r.decisionNote,
    createdAt: x.r.createdAt.toISOString(), decidedAt: x.r.decidedAt ? x.r.decidedAt.toISOString() : null,
    student: { id: x.r.studentId, name: x.studentName, registerNumber: x.registerNumber, className: x.className },
    fromTeam: { id: x.r.fromTeamId, name: name.get(x.r.fromTeamId) ?? '' },
    toTeam: { id: x.r.toTeamId, name: name.get(x.r.toTeamId) ?? '', fill: describeFill(size.get(x.r.toTeamId) ?? 0, settings) },
    requestedBy: { userId: x.r.requestedBy, name: x.requesterName ?? 'Faculty' },
  }));
}

/** Other teams in the same cycle (with fill) that a supervising faculty member can ask to move a student into. */
export async function listChangeTargets(facultyUserId: string, fromTeamId: string) {
  const facultyId = await facultyProfileId(facultyUserId);
  const [supervises] = await db.select().from(schema.facultyAssignments)
    .where(and(eq(schema.facultyAssignments.teamId, fromTeamId), eq(schema.facultyAssignments.facultyId, facultyId)));
  if (!supervises) throw new HttpError(403, 'You do not supervise this team', 'FORBIDDEN');
  const [from] = await db.select({ cycleId: schema.teams.cycleId }).from(schema.teams).where(eq(schema.teams.id, fromTeamId));
  if (!from) throw new HttpError(404, 'Team not found', 'TEAM_NOT_FOUND');
  const teams = await db.select({ id: schema.teams.id, name: schema.teams.name }).from(schema.teams)
    .where(and(eq(schema.teams.cycleId, from.cycleId), sql`${schema.teams.id} <> ${fromTeamId}`, isNull(schema.teams.archivedAt))).orderBy(schema.teams.name);
  const sizes = teams.length
    ? await db.select({ teamId: schema.teamMembers.teamId, n: sql<number>`count(*)::int` }).from(schema.teamMembers).where(inArray(schema.teamMembers.teamId, teams.map((t) => t.id))).groupBy(schema.teamMembers.teamId)
    : [];
  const settings = await db.transaction((tx) => readTeamSizeSettings(tx));
  const size = new Map(sizes.map((s) => [s.teamId, s.n]));
  return { teams: teams.map((t) => ({ id: t.id, name: t.name, fill: describeFill(size.get(t.id) ?? 0, settings) })) };
}

export async function listFacultyRequests(facultyUserId: string) {
  return { requests: await describeRows(eq(schema.teamChangeRequests.requestedBy, facultyUserId)) };
}

export function cancelRequest(facultyUserId: string, id: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(schema.teamChangeRequests)
      .where(and(eq(schema.teamChangeRequests.id, id), eq(schema.teamChangeRequests.requestedBy, facultyUserId))).for('update');
    if (!row) throw new HttpError(404, 'Request not found', 'NOT_FOUND');
    if (row.status !== 'PENDING') throw new HttpError(409, 'Only a pending request can be cancelled', 'REQUEST_NOT_PENDING');
    await tx.update(schema.teamChangeRequests).set({ status: 'CANCELLED', decidedAt: new Date() }).where(eq(schema.teamChangeRequests.id, id));
    await recordAudit(tx, { actorUserId: facultyUserId, action: 'TEAM_CHANGE_CANCELLED', teamId: row.fromTeamId, metadata: { requestId: id, studentId: row.studentId } });
    return { id, status: 'CANCELLED' as const };
  });
}

export async function pendingCount(): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.teamChangeRequests).where(eq(schema.teamChangeRequests.status, 'PENDING'));
  return row?.n ?? 0;
}

export async function listAdminRequests(status?: Status) {
  const requests = await describeRows(status ? eq(schema.teamChangeRequests.status, status) : undefined);
  return { requests, pendingCount: await pendingCount() };
}

async function decide(adminUserId: string, id: string, decision: 'APPROVED' | 'REJECTED', note: string | undefined) {
  const created: NotificationRow[] = [];
  const result = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(schema.teamChangeRequests).where(eq(schema.teamChangeRequests.id, id)).for('update');
    if (!row) throw new HttpError(404, 'Request not found', 'NOT_FOUND');
    if (row.status !== 'PENDING') throw new HttpError(409, 'This request has already been decided', 'REQUEST_NOT_PENDING');
    const [student] = await tx.select({ name: schema.studentProfiles.name, userId: schema.studentProfiles.userId }).from(schema.studentProfiles).where(eq(schema.studentProfiles.id, row.studentId));
    const [toTeam] = await tx.select({ name: schema.teams.name }).from(schema.teams).where(eq(schema.teams.id, row.toTeamId));
    if (decision === 'APPROVED') {
      const [membership] = await tx.select().from(schema.teamMembers).where(eq(schema.teamMembers.studentId, row.studentId));
      if (!membership || membership.teamId !== row.fromTeamId) throw new HttpError(409, 'The student is no longer in the original team; reject this request', 'REQUEST_STALE');
      await moveMemberTx(tx, adminUserId, row.fromTeamId, row.studentId, row.toTeamId, { requestId: id });
    }
    await tx.update(schema.teamChangeRequests)
      .set({ status: decision, decidedBy: adminUserId, decidedAt: new Date(), decisionNote: note ?? null })
      .where(eq(schema.teamChangeRequests.id, id));
    await recordAudit(tx, {
      actorUserId: adminUserId, action: decision === 'APPROVED' ? 'TEAM_CHANGE_APPROVED' : 'TEAM_CHANGE_REJECTED',
      targetUserId: student?.userId ?? null, teamId: row.toTeamId,
      metadata: { requestId: id, studentId: row.studentId, fromTeamId: row.fromTeamId, toTeamId: row.toTeamId, note: note ?? null },
    });
    created.push(...await recordDirectNotification(tx, {
      type: decision === 'APPROVED' ? 'TEAM_CHANGE_APPROVED' : 'TEAM_CHANGE_REJECTED',
      actorUserId: adminUserId, teamId: row.fromTeamId, entityType: 'team_change_request', entityId: id, occurrenceKey: id,
      payload: { studentName: student?.name, toTeamName: toTeam?.name, ...(note ? { note } : {}) },
      recipientUserId: row.requestedBy, recipientRole: 'FACULTY',
    }));
    return { id, status: decision };
  });
  publishNotifications(created);
  return result;
}

export const approveRequest = (adminUserId: string, id: string, note?: string) => decide(adminUserId, id, 'APPROVED', note);
export const rejectRequest = (adminUserId: string, id: string, note: string) => decide(adminUserId, id, 'REJECTED', note);
