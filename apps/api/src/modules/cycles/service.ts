import { schema, eq, and, desc, gt, lt, inArray, sql } from '@service-learning/db';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { recordAudit } from '../accounts/audit';
import { publishNotifications, recordDirectNotification, type NotificationRow } from '../../notifications/recorder';

/**
 * The "current cycle" (docs/cycles.md): the one cycle with status ACTIVE. Everything new defaults to it, and everyone whose
 * team belongs to another cycle is read-only unless an admin grants a short edit window. Cycles are an admin-panel concern;
 * nothing here changes a team's cycle implicitly.
 */

type Exec = Pick<typeof db, 'select'>;
export type CycleTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function getCurrentCycle(exec: Exec = db) {
  const [cycle] = await exec.select().from(schema.serviceLearningCycles).where(eq(schema.serviceLearningCycles.status, 'ACTIVE')).limit(1);
  return cycle ?? null;
}

/** The cycle a request should use: the one named, otherwise the current one (409 when none is set up yet). */
export async function resolveCycleId(cycleId: string | undefined, exec: Exec = db): Promise<string> {
  if (cycleId) return cycleId;
  const current = await getCurrentCycle(exec);
  if (!current) throw new HttpError(409, 'No cycle is current yet. Create or activate one under Cycles first.', 'NO_CURRENT_CYCLE');
  return current.id;
}

/** Makes `id` the current cycle. The old current cycle is completed first so the one-ACTIVE unique index never trips. */
export function activateCycle(adminUserId: string, id: string) {
  return db.transaction(async (tx) => {
    // One switch at a time: the demote-then-promote below must not interleave with another admin's switch to a different cycle.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'cycle-activation'}))`);
    const [target] = await tx.select().from(schema.serviceLearningCycles).where(eq(schema.serviceLearningCycles.id, id)).for('update');
    if (!target) throw new HttpError(404, 'Cycle not found', 'CYCLE_NOT_FOUND');
    if (target.status === 'ACTIVE') return { cycle: target };
    await tx.update(schema.serviceLearningCycles).set({ status: 'COMPLETED' }).where(eq(schema.serviceLearningCycles.status, 'ACTIVE'));
    const [cycle] = await tx.update(schema.serviceLearningCycles).set({ status: 'ACTIVE' }).where(eq(schema.serviceLearningCycles.id, id)).returning();
    await recordAudit(tx, { actorUserId: adminUserId, action: 'CYCLE_ACTIVATED', metadata: { cycleId: id, name: target.name } });
    return { cycle: cycle! };
  });
}

/** A team's cycle is "open" for edits only while it is the current one. */
export async function isTeamCycleCurrent(teamId: string, exec: Exec = db): Promise<boolean> {
  const [row] = await exec.select({ status: schema.serviceLearningCycles.status }).from(schema.teams)
    .innerJoin(schema.serviceLearningCycles, eq(schema.teams.cycleId, schema.serviceLearningCycles.id)).where(eq(schema.teams.id, teamId));
  return row?.status === 'ACTIVE';
}

/** Faculty (and anyone without a grant mechanism) cannot change a team that is outside the current cycle. */
export async function assertTeamCycleWritable(teamId: string) {
  if (!(await isTeamCycleCurrent(teamId))) throw new HttpError(403, 'This team belongs to a past cycle and is read-only', 'CYCLE_READ_ONLY');
}

export interface StudentCycleState {
  teamId: string | null;
  cycleId: string | null;
  cycleName: string | null;
  isCurrent: boolean;
  /** True while the student may write: current cycle, no team, or a live edit window. */
  canEdit: boolean;
  editWindow: { requestId: string; expiresAt: string } | null;
  pendingRequest: { id: string; reason: string; createdAt: string } | null;
}

export async function getStudentCycleState(userId: string): Promise<StudentCycleState> {
  const [row] = await db.select({ teamId: schema.teams.id, cycleId: schema.teams.cycleId, cycleName: schema.serviceLearningCycles.name, status: schema.serviceLearningCycles.status })
    .from(schema.studentProfiles)
    .innerJoin(schema.teamMembers, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
    .innerJoin(schema.teams, eq(schema.teamMembers.teamId, schema.teams.id))
    .innerJoin(schema.serviceLearningCycles, eq(schema.teams.cycleId, schema.serviceLearningCycles.id))
    .where(eq(schema.studentProfiles.userId, userId));
  if (!row) return { teamId: null, cycleId: null, cycleName: null, isCurrent: true, canEdit: true, editWindow: null, pendingRequest: null };
  const isCurrent = row.status === 'ACTIVE';
  if (isCurrent) return { teamId: row.teamId, cycleId: row.cycleId, cycleName: row.cycleName, isCurrent, canEdit: true, editWindow: null, pendingRequest: null };
  const now = new Date();
  const [grant] = await db.select().from(schema.editAccessRequests)
    .where(and(eq(schema.editAccessRequests.userId, userId), eq(schema.editAccessRequests.cycleId, row.cycleId), eq(schema.editAccessRequests.status, 'APPROVED'), gt(schema.editAccessRequests.expiresAt, now)))
    .orderBy(desc(schema.editAccessRequests.expiresAt)).limit(1);
  const [pending] = await db.select().from(schema.editAccessRequests)
    .where(and(eq(schema.editAccessRequests.userId, userId), eq(schema.editAccessRequests.status, 'PENDING'))).limit(1);
  return {
    teamId: row.teamId, cycleId: row.cycleId, cycleName: row.cycleName, isCurrent, canEdit: !!grant,
    editWindow: grant ? { requestId: grant.id, expiresAt: grant.expiresAt!.toISOString() } : null,
    pendingRequest: pending ? { id: pending.id, reason: pending.reason, createdAt: pending.createdAt.toISOString() } : null,
  };
}

/** Write gate for students: 403 CYCLE_READ_ONLY unless their team is in the current cycle or a live grant covers now. */
export async function assertStudentCanWrite(userId: string) {
  const state = await getStudentCycleState(userId);
  if (!state.canEdit) throw new HttpError(403, 'Your cycle is not the current one, so it is read-only. Request edit access to make a change.', 'CYCLE_READ_ONLY');
}

function lockStudentEditAccess(tx: CycleTx, userId: string) {
  return tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'edit-access:' + userId}))`);
}

export async function requestEditAccess(user: { id: string }, reason: string) {
  const state = await getStudentCycleState(user.id);
  if (!state.teamId || !state.cycleId) throw new HttpError(409, 'You are not in a team', 'NOT_A_MEMBER');
  if (state.isCurrent) throw new HttpError(409, 'Your cycle is current; you can already edit', 'CYCLE_NOT_READ_ONLY');
  const created: NotificationRow[] = [];
  const row = await db.transaction(async (tx) => {
    // Same per-student lock as `decide`, so a submission cannot slip in beside an approval that is being committed.
    await lockStudentEditAccess(tx, user.id);
    const [live] = await tx.select({ id: schema.editAccessRequests.id }).from(schema.editAccessRequests)
      .where(and(eq(schema.editAccessRequests.userId, user.id), eq(schema.editAccessRequests.status, 'APPROVED'), gt(schema.editAccessRequests.expiresAt, new Date()))).limit(1);
    if (live) throw new HttpError(409, 'You already have an active edit window', 'EDIT_WINDOW_ACTIVE');
    const [r] = await tx.insert(schema.editAccessRequests).values({ userId: user.id, cycleId: state.cycleId!, reason }).returning();
    const admins = await tx.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.role, 'ADMIN'), eq(schema.users.status, 'ACTIVE')));
    // One at a time: a rejected chain must not leave sibling statements running on a rolled-back transaction.
    for (const a of admins) {
      created.push(...await recordDirectNotification(tx, {
        type: 'EDIT_ACCESS_REQUESTED', actorUserId: user.id, teamId: state.teamId!, entityType: 'edit_access_request', entityId: r!.id, occurrenceKey: r!.id,
        payload: { note: reason }, recipientUserId: a.id, recipientRole: 'ADMIN',
      }));
    }
    return r!;
  });
  publishNotifications(created);
  return { request: { id: row.id, status: row.status } };
}

export async function cancelEditAccess(userId: string, id: string) {
  const [row] = await db.update(schema.editAccessRequests).set({ status: 'CANCELLED', decidedAt: new Date() })
    .where(and(eq(schema.editAccessRequests.id, id), eq(schema.editAccessRequests.userId, userId), eq(schema.editAccessRequests.status, 'PENDING'))).returning({ id: schema.editAccessRequests.id });
  if (!row) throw new HttpError(404, 'No pending request found', 'NOT_FOUND');
  return { id, status: 'CANCELLED' as const };
}

const EDIT_ACCESS_PAGE_SIZE = 50;
const DECIDED_STATUSES = ['APPROVED', 'REJECTED', 'CANCELLED'] as const;

/**
 * Newest first, one page at a time. `status` may be a single status or DECIDED (everything except PENDING); the filter is
 * applied in SQL before the page limit, and `before` (the previous page's `nextCursor`) continues the listing.
 */
export async function listEditAccessRequests(status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'DECIDED', before?: string) {
  let statusFilter;
  if (status === 'DECIDED') statusFilter = inArray(schema.editAccessRequests.status, [...DECIDED_STATUSES]);
  else if (status) statusFilter = eq(schema.editAccessRequests.status, status);
  const conditions = [
    statusFilter,
    before ? lt(schema.editAccessRequests.createdAt, new Date(before)) : undefined,
  ];
  const rows = await db.select({
    r: schema.editAccessRequests, studentName: schema.studentProfiles.name, registerNumber: schema.studentProfiles.rollNumber,
    cycleName: schema.serviceLearningCycles.name, teamName: schema.teams.name,
  }).from(schema.editAccessRequests)
    .innerJoin(schema.studentProfiles, eq(schema.studentProfiles.userId, schema.editAccessRequests.userId))
    .innerJoin(schema.serviceLearningCycles, eq(schema.serviceLearningCycles.id, schema.editAccessRequests.cycleId))
    .leftJoin(schema.teamMembers, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
    .leftJoin(schema.teams, eq(schema.teams.id, schema.teamMembers.teamId))
    .where(and(...conditions))
    .orderBy(desc(schema.editAccessRequests.createdAt)).limit(EDIT_ACCESS_PAGE_SIZE + 1);
  const hasMore = rows.length > EDIT_ACCESS_PAGE_SIZE;
  const page = hasMore ? rows.slice(0, EDIT_ACCESS_PAGE_SIZE) : rows;
  const [pending] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.editAccessRequests).where(eq(schema.editAccessRequests.status, 'PENDING'));
  const now = Date.now();
  return {
    pendingCount: pending?.n ?? 0,
    nextCursor: hasMore ? page[page.length - 1]!.r.createdAt.toISOString() : null,
    requests: page.map((x) => ({
      id: x.r.id, status: x.r.status, reason: x.r.reason, durationMinutes: x.r.durationMinutes,
      createdAt: x.r.createdAt.toISOString(), decidedAt: x.r.decidedAt ? x.r.decidedAt.toISOString() : null,
      expiresAt: x.r.expiresAt ? x.r.expiresAt.toISOString() : null,
      live: x.r.status === 'APPROVED' && !!x.r.expiresAt && x.r.expiresAt.getTime() > now,
      student: { name: x.studentName, registerNumber: x.registerNumber }, cycleName: x.cycleName, teamName: x.teamName,
    })),
  };
}

async function decide(adminUserId: string, id: string, decision: 'APPROVED' | 'REJECTED', durationMinutes?: 15 | 30) {
  const created: NotificationRow[] = [];
  const result = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(schema.editAccessRequests).where(eq(schema.editAccessRequests.id, id)).for('update');
    if (!row) throw new HttpError(404, 'Request not found', 'NOT_FOUND');
    await lockStudentEditAccess(tx, row.userId);
    if (row.status !== 'PENDING') throw new HttpError(409, 'This request has already been decided', 'REQUEST_NOT_PENDING');
    const decidedAt = new Date();
    const expiresAt = decision === 'APPROVED' ? new Date(decidedAt.getTime() + durationMinutes! * 60_000) : null;
    await tx.update(schema.editAccessRequests)
      .set({ status: decision, decidedBy: adminUserId, decidedAt, durationMinutes: decision === 'APPROVED' ? durationMinutes! : null, expiresAt })
      .where(eq(schema.editAccessRequests.id, id));
    const [membership] = await tx.select({ teamId: schema.teamMembers.teamId }).from(schema.teamMembers)
      .innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id)).where(eq(schema.studentProfiles.userId, row.userId));
    await recordAudit(tx, {
      actorUserId: adminUserId, action: decision === 'APPROVED' ? 'EDIT_ACCESS_APPROVED' : 'EDIT_ACCESS_REJECTED', targetUserId: row.userId,
      teamId: membership?.teamId ?? null, metadata: { requestId: id, ...(durationMinutes ? { durationMinutes } : {}) },
    });
    // A student removed from their team after asking is still told the outcome: fall back to the team the request was filed from.
    let notifyTeamId = membership?.teamId ?? null;
    if (!notifyTeamId) {
      const [filed] = await tx.select({ teamId: schema.domainEvents.teamId }).from(schema.domainEvents)
        .where(and(eq(schema.domainEvents.type, 'EDIT_ACCESS_REQUESTED'), eq(schema.domainEvents.entityId, id))).limit(1);
      notifyTeamId = filed?.teamId ?? null;
    }
    if (notifyTeamId) {
      created.push(...await recordDirectNotification(tx, {
        type: decision === 'APPROVED' ? 'EDIT_ACCESS_APPROVED' : 'EDIT_ACCESS_REJECTED', actorUserId: adminUserId, teamId: notifyTeamId,
        entityType: 'edit_access_request', entityId: id, occurrenceKey: id,
        payload: durationMinutes ? { note: `${durationMinutes} minutes` } : {}, recipientUserId: row.userId, recipientRole: 'STUDENT',
      }));
    }
    return { id, status: decision, expiresAt: expiresAt ? expiresAt.toISOString() : null };
  });
  publishNotifications(created);
  return result;
}

export const approveEditAccess = (adminUserId: string, id: string, minutes: 15 | 30) => decide(adminUserId, id, 'APPROVED', minutes);
export const rejectEditAccess = (adminUserId: string, id: string) => decide(adminUserId, id, 'REJECTED');
