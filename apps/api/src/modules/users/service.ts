import { schema, eq, and, or, isNull, asc, count, ilike } from '@service-learning/db';
import type { ListUsersQuery, UpdateUserStatusInput } from '@service-learning/validation';
import { db } from '../../db';
import { HttpError } from '../../errors';
import type { UserRow } from '../../sessions';
import type { SessionEvents } from '../../shared/session-events';
import { notificationHub } from '../../notifications/hub';
import { logger } from '../../observability/logger';
import { isForeignKeyViolation } from '../../db-errors';
import { recordAudit } from '../accounts/audit';

/**
 * User use cases. Relocated verbatim from the route handlers (Milestone L4.4): the admin-lock transaction, the
 * post-commit WebSocket disconnect, the SESSION_REVOKED security event and the audit log run in the same order.
 */

/** Escape LIKE wildcards so a search for "50%" matches literally instead of everything. */
const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

/** Paginated, filtered account list. Filtering and paging happen in SQL so it scales to many thousands of users. */
export async function listUsers({ q, role, status, page, pageSize }: ListUsersQuery) {
  const needle = q ? likePattern(q) : null;
  const where = and(
    role ? eq(schema.users.role, role) : undefined,
    status ? eq(schema.users.status, status) : undefined,
    needle ? or(
      ilike(schema.users.email, needle),
      ilike(schema.studentProfiles.name, needle),
      ilike(schema.facultyProfiles.name, needle),
    ) : undefined,
  );

  const [countRow] = await db.select({ total: count() }).from(schema.users)
    .leftJoin(schema.studentProfiles, eq(schema.studentProfiles.userId, schema.users.id))
    .leftJoin(schema.facultyProfiles, eq(schema.facultyProfiles.userId, schema.users.id))
    .where(where);
  const total = countRow?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);

  const rows = await db.select({
    id: schema.users.id, email: schema.users.email, role: schema.users.role, status: schema.users.status,
    passwordHash: schema.users.passwordHash,
    studentName: schema.studentProfiles.name, facultyName: schema.facultyProfiles.name, adminName: schema.adminProfiles.name,
  }).from(schema.users)
    .leftJoin(schema.studentProfiles, eq(schema.studentProfiles.userId, schema.users.id))
    .leftJoin(schema.facultyProfiles, eq(schema.facultyProfiles.userId, schema.users.id))
    .leftJoin(schema.adminProfiles, eq(schema.adminProfiles.userId, schema.users.id))
    .where(where)
    // email is unique, so ordering by it makes pages stable.
    .orderBy(asc(schema.users.email))
    .limit(pageSize).offset((safePage - 1) * pageSize);
  return {
    users: rows.map(({ studentName, facultyName, adminName, passwordHash, ...u }) => ({
      ...u, name: studentName ?? facultyName ?? adminName ?? null, invited: passwordHash === null,
    })),
    page: safePage, pageSize, total, totalPages,
  };
}

/** Account archive: ACTIVE <-> INACTIVE. Accounts with recorded work are archived this way, not deleted (see deleteUser). */
export async function updateUserStatus(actor: UserRow, targetId: string, body: UpdateUserStatusInput, requestId: string | undefined, events: SessionEvents) {
  const { status } = body;

  const result = await db.transaction(async (tx) => {
    // Lock every active admin (stable order): concurrent account changes serialize, and an admin who
    // was deactivated while this request was in flight is no longer in the set, so two admins can
    // never deactivate each other and leave the platform without a usable administrator.
    const admins = await tx.select({ id: schema.users.id }).from(schema.users)
      .where(and(eq(schema.users.role, 'ADMIN'), eq(schema.users.status, 'ACTIVE')))
      .orderBy(schema.users.id)
      .for('update');
    if (!admins.some((a) => a.id === actor.id)) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
    if (targetId === actor.id && status === 'INACTIVE') {
      throw new HttpError(409, 'You cannot deactivate your own account', 'CANNOT_DEACTIVATE_SELF');
    }

    const [target] = await tx.select().from(schema.users).where(eq(schema.users.id, targetId)).for('update');
    if (!target) throw new HttpError(404, 'User not found', 'NOT_FOUND');
    if (target.status === status) throw new HttpError(409, `User is already ${status}`, 'USER_STATE_UNCHANGED');

    const [user] = await tx.update(schema.users).set({ status, updatedAt: new Date() }).where(eq(schema.users.id, targetId))
      .returning({ id: schema.users.id, email: schema.users.email, role: schema.users.role, status: schema.users.status });
    // Explicit revocation: deactivation takes effect immediately and a later reactivation does not
    // resurrect old sessions (the user must log in again).
    const revoked = status === 'INACTIVE'
      ? await tx.update(schema.sessions).set({ revokedAt: new Date() })
          .where(and(eq(schema.sessions.userId, targetId), isNull(schema.sessions.revokedAt)))
          .returning({ id: schema.sessions.id })
      : [];
    await recordAudit(tx, { actorUserId: actor.id, action: 'USER_STATUS_CHANGED', targetUserId: targetId, metadata: { fromStatus: target.status, toStatus: status } });
    return { user, revokedSessions: revoked.length };
  });
  if (status === 'INACTIVE') notificationHub.disconnectUser(targetId, 'account deactivated');
  if (result.revokedSessions > 0) events.sessionRevoked({ requestId, userId: targetId, detail: { reason: 'user_status', actor: actor.id, count: result.revokedSessions } });
  logger.info('audit', { event: 'user.status', actor: actor.id, target: targetId, status: status, revokedSessions: result.revokedSessions });
  return result;
}

/**
 * Permanently deletes an account that has no history (ADR 26). Profiles, sessions and account tokens cascade; any other
 * row that still references the user (reports, updates, requests, notifications, ...) makes the database refuse, which is
 * reported as 409 HAS_HISTORY so the admin deactivates instead. You cannot delete yourself, so the platform always keeps
 * the admin who is acting. Writes an audit row with a snapshot of who was deleted.
 */
export async function deleteUser(actor: UserRow, targetId: string, requestId: string | undefined, events: SessionEvents) {
  try {
    const result = await db.transaction(async (tx) => {
      // Same admin lock as updateUserStatus: concurrent account changes serialize.
      const admins = await tx.select({ id: schema.users.id }).from(schema.users)
        .where(and(eq(schema.users.role, 'ADMIN'), eq(schema.users.status, 'ACTIVE')))
        .orderBy(schema.users.id)
        .for('update');
      if (!admins.some((a) => a.id === actor.id)) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
      if (targetId === actor.id) throw new HttpError(409, 'You cannot delete your own account', 'CANNOT_DELETE_SELF');

      const [target] = await tx.select().from(schema.users).where(eq(schema.users.id, targetId)).for('update');
      if (!target) throw new HttpError(404, 'User not found', 'NOT_FOUND');

      const [student] = await tx.select({ id: schema.studentProfiles.id, name: schema.studentProfiles.name }).from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, targetId));
      const [faculty] = await tx.select({ name: schema.facultyProfiles.name }).from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, targetId));
      const [admin] = await tx.select({ name: schema.adminProfiles.name }).from(schema.adminProfiles).where(eq(schema.adminProfiles.userId, targetId));
      // A student who leads a team: clear the leader first so the team is left without one rather than blocking the delete.
      if (student) await tx.update(schema.teams).set({ leaderId: null }).where(eq(schema.teams.leaderId, student.id));

      const revoked = await tx.select({ id: schema.sessions.id }).from(schema.sessions)
        .where(and(eq(schema.sessions.userId, targetId), isNull(schema.sessions.revokedAt)));
      await tx.delete(schema.users).where(eq(schema.users.id, targetId));
      await recordAudit(tx, {
        actorUserId: actor.id, action: 'USER_DELETED', targetUserId: targetId,
        metadata: { email: target.email, role: target.role, name: student?.name ?? faculty?.name ?? admin?.name ?? null },
      });
      return { id: targetId, deleted: true as const, revokedSessions: revoked.length };
    });
    notificationHub.disconnectUser(targetId, 'account deleted');
    if (result.revokedSessions > 0) events.sessionRevoked({ requestId, userId: targetId, detail: { reason: 'user_deleted', actor: actor.id, count: result.revokedSessions } });
    logger.info('audit', { event: 'user.deleted', actor: actor.id, target: targetId });
    return { id: result.id, deleted: result.deleted };
  } catch (e) {
    if (isForeignKeyViolation(e)) {
      throw new HttpError(409, 'This account has recorded work (reports, updates, requests or similar), so it cannot be deleted. Deactivate it instead.', 'HAS_HISTORY');
    }
    throw e;
  }
}
