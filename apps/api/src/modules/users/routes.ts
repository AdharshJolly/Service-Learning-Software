import type { Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { schema, eq, and, isNull } from '@service-learning/db';
import { updateUserStatusSchema, uuidParamSchema } from '@service-learning/validation';
import { db } from '../../db';
import { HttpError } from '../../errors';
import type { UserRow } from '../../sessions';
import { emitSecurityEvent } from '../../observability/security-events';
import { notificationHub } from '../../notifications/hub';
import { logger } from '../../observability/logger';
import type { Env } from '../../shared/env';
import type { ValidationHook } from '../../shared/validation-hook';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
};

export function registerUserRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  app.get('/api/users', authMiddleware, roleMiddleware(['ADMIN']), async (c) => {
    const rows = await db.select({
      id: schema.users.id, email: schema.users.email, role: schema.users.role, status: schema.users.status,
      studentName: schema.studentProfiles.name, facultyName: schema.facultyProfiles.name,
    }).from(schema.users)
      .leftJoin(schema.studentProfiles, eq(schema.studentProfiles.userId, schema.users.id))
      .leftJoin(schema.facultyProfiles, eq(schema.facultyProfiles.userId, schema.users.id));
    return c.json({ users: rows.map(({ studentName, facultyName, ...u }) => ({ ...u, name: studentName ?? facultyName ?? null })) });
  });
  // Account lifecycle: ACTIVE <-> INACTIVE only; users are never deleted so history stays attributable.
  app.patch('/api/users/:id/status', authMiddleware, roleMiddleware(['ADMIN']),
    zValidator('param', uuidParamSchema, validationHook), zValidator('json', updateUserStatusSchema, validationHook),
    async (c) => {
      const { id: targetId } = c.req.valid('param');
      const { status } = c.req.valid('json');
      const actor = c.get('user') as UserRow;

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
        return { user, revokedSessions: revoked.length };
      });
      if (status === 'INACTIVE') notificationHub.disconnectUser(targetId, 'account deactivated');
      if (result.revokedSessions > 0) emitSecurityEvent({ type: 'SESSION_REVOKED', requestId: c.get('requestId'), userId: targetId, detail: { reason: 'user_status', actor: actor.id, count: result.revokedSessions } });
      logger.info('audit', { event: 'user.status', actor: actor.id, target: targetId, status: status, revokedSessions: result.revokedSessions });
      return c.json(result);
    });
}
