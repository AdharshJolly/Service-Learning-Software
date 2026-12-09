import type { Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { createUserSchema, listUsersQuerySchema, updateUserStatusSchema, uuidParamSchema } from '@service-learning/validation';
import type { UserRow } from '../../sessions';
import type { Env } from '../../shared/env';
import type { AppContext } from '../../shared/app-context';
import type { ValidationHook } from '../../shared/validation-hook';
import { createUser } from '../accounts/service';
import { issueAccountLink } from '../accounts/links';
import { listUsers, updateUserStatus, deleteUser } from './service';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
  ctx: AppContext;
};

export function registerUserRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook, ctx }: Deps) {
  app.get('/api/users', authMiddleware, roleMiddleware(['ADMIN']), zValidator('query', listUsersQuerySchema, validationHook), async (c) => {
    return c.json(await listUsers(c.req.valid('query')));
  });
  // Admin creates an account; the user receives an invite link and sets their own password.
  app.post('/api/users', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createUserSchema, validationHook), async (c) => {
    const actor = c.get('user') as UserRow;
    return c.json(await createUser(actor.id, c.req.valid('json'), ctx), 201);
  });
  // Resend the invite while the account has no password yet; issue a reset link once it does.
  app.post('/api/users/:id/invite', authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const actor = c.get('user') as UserRow;
    return c.json(await issueAccountLink(actor.id, c.req.valid('param').id, 'INVITE', ctx));
  });
  app.post('/api/users/:id/reset-password', authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const actor = c.get('user') as UserRow;
    return c.json(await issueAccountLink(actor.id, c.req.valid('param').id, 'RESET', ctx));
  });
  // Delete only works for accounts with no history; otherwise 409 HAS_HISTORY and the admin deactivates instead.
  app.delete('/api/users/:id', authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const actor = c.get('user') as UserRow;
    return c.json(await deleteUser(actor, c.req.valid('param').id, c.get('requestId'), ctx.sessionEvents));
  });
  // Account archive: ACTIVE <-> INACTIVE; the account and its history stay attributable.
  app.patch('/api/users/:id/status', authMiddleware, roleMiddleware(['ADMIN']),
    zValidator('param', uuidParamSchema, validationHook), zValidator('json', updateUserStatusSchema, validationHook),
    async (c) => {
      const { id: targetId } = c.req.valid('param');
      const body = c.req.valid('json');
      const actor = c.get('user') as UserRow;
      const result = await updateUserStatus(actor, targetId, body, c.get('requestId'), ctx.sessionEvents);
      return c.json(result);
    });
}
